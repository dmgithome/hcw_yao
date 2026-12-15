"""Second pass on the frozen local Yao snapshot only. Never opens a live file."""
from contextlib import closing
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, os, sqlite3, sys
from reconcile import PINS, sealed, digest, check, restore_check
V1='6f77d235c5e6df70244fb3d0382c8c14464a053019967ab8e3d4c9b26c97f729'
MANIFEST='ce8fd934272bcaa064d2e799a097386fd03d480f7fe5b590ad2b7c16cfcab25b'
SPD='8f6b8bde66a333235d87598ce3e1bb39ed71d6c3f1901ccc1c2495789c8aef24'
def ref(value):
    return hashlib.sha256(str(value).encode()).hexdigest()

def revise(c,view):
    edits=[]
    before=[]
    def row(table,i):
        cur=c.execute('select * from '+table+' where id=?',(i,))
        return dict(zip([col[0] for col in cur.description],cur.fetchone()))
    def change(table,i,action,target,**fields):
        original=row(table,i)
        if fields:
            assert any(original[k]!=v for k,v in fields.items())
            cmd='update '+table+' set '+','.join(k+'=?' for k in fields)
        else:
            cmd='delete from '+table
        assert c.execute(cmd+' where id=?',(*fields.values(),i)).rowcount==1
        edits.append((table,i,action,target))
        before.append(dict(table=table,original=original,after=row(table,i) if fields else None))
    # Prove all five event cycles from SPD independently, including charge/refund linkage.
    links={50212:(24724,24735),50213:(24705,24748),56740:(51869,51906),51969:(51875,51899)}
    tags={ref(row('stock_movement',m)['rfid']):m for m in [543708,*links]}
    evidence=defaultdict(list)
    with view.open() as f:
        next(f)
        for line_no,line in enumerate(f,2):
            tag,at,k,code,charge,refund=json.loads(line)
            if tag in tags:
                evidence[tags[tag]].append((at[:19],int(k),code,charge,refund,line_no))
    for mid in tags.values():
        ev=sorted(evidence[mid])
        assert [r[1] for r in ev]==[0,1,0]
        assert ev[0][3:5]==ev[1][3:5] and all(ev[0][3:5]) and ev[2][3] and ev[2][3]!=ev[0][3] and not ev[2][4]
        tag=row('stock_movement',mid)['rfid']
        logs=c.execute("select id,creat_time,type,code from consumableLog where rfid=? order by creat_time",(tag,)).fetchall()
        assert [(dt,k,ref(code)) for i,dt,k,code in logs]==[r[:3] for r in ev]
        canon=[]
        for log,dt,k,code in logs:
            (move,)=c.execute("select id from stock_movement where log_source_id=? and rfid=? and operation_type=?",
                ('consumable_log&'+str(log),tag,['Consume','ReturnUsed'][k])).fetchall()
            canon.append(move[0])
        if mid==543708:
            assert canon==[24665,24692,543708]
            assert row('inventory',2575)['rfid']==tag
            for move,(log,dt,k,code) in zip(canon[:2],logs):
                change('stock_movement',move,'event_time',log,created_at=dt)
            continue
        a,b=links[mid]
        seq=[x[0] for x in c.execute("select id from stock_movement where rfid=? order by id",(tag,))]
        idx=seq.index(a)
        assert idx>0 and seq[idx:idx+3]==[a,b,mid]
        for move in (a,b):
            duplicate=row('stock_movement',move)
            k=['Consume','ReturnUsed'].index(duplicate['operation_type'])
            assert duplicate['log_source_id']=='consumable_log&tmp:'+tag+'|'+ev[k][0]+'|'+str(k)
            assert canon[k]<move
            change('stock_movement',move,'duplicate_event',canon[k])
        prev=row('stock_movement',seq[idx-1])
        nxt=row('stock_movement',mid)
        assert prev['location_to_id']==nxt['location_from_id'] and nxt['status_from']=='usedReturn'
        assert prev['status_to']=={50212:'consumed',50213:'consumed',56740:'inStock',51969:'taken'}[mid]
        # Derived ledger predecessor only. Preserve the return document and archive exactly as captured.
        change('stock_movement',mid,'previous_state',prev['id'],status_from=prev['status_to'])

    def same(a,b,skip):
        assert {k for k in a if a[k]!=b[k]}==set(skip)
    for detail,move in [(123376,348650),(130833,370300),(146517,408613),(181522,496598)]:
        d=row('TakeAndReturnLogDetail',detail)
        same(d,row('TakeAndReturnLogDetail',detail+1),['id'])
        m=row('stock_movement',move)
        same(m,row('stock_movement',move+1),['id','log_source_id'])
        assert m['rfid']==d['rfid']
        for j in (0,1):
            assert row('stock_movement',move+j)['log_source_id']=='take_and_return_detail&'+str(detail+j)
        head=d['operationRecordId']
        col='takedNum' if d['type']=='take' else 'returnNum'
        n,unique=c.execute("select count(*),count(distinct rfid) from TakeAndReturnLogDetail where operationRecordId=? and type=?",(head,d['type'])).fetchone()
        assert n==unique+1==row('TakeAndReturnLog',head)[col]
        change('stock_movement',move+1,'duplicate_door',move)
        change('TakeAndReturnLogDetail',detail+1,'duplicate_door',detail)
        change('TakeAndReturnLog',head,'unique_tags',detail,**{col:unique})

    h=row('transfer_orders',1863)
    same(h,row('transfer_orders',1864),['id'])
    def transfer_ids(i):
        return [r[0] for r in c.execute('select id from transfer_order_items where transfer_order_id=? order by rfid',(i,))]
    ids=transfer_ids(1863)
    extras=transfer_ids(1864)
    assert len(ids)==len(extras)==13
    seen=set()
    for a,b in zip(ids,extras):
        d=row('transfer_order_items',a)
        same(d,row('transfer_order_items',b),['id','transfer_order_id'])
        assert d['rfid'] not in seen
        seen.add(d['rfid'])
        assert c.execute("""select count(*) from stock_movement where log_source_id=? and rfid=? and operation_type='Transfer'
                and location_from_id=? and location_to_id=? and created_at=?""",
                ('transfer_pda&'+h['orderNo']+'&'+d['rfid'],d['rfid'],h['from_location_id'],h['to_location_id'],h['created_at'])).fetchone()==(1,)
        change('transfer_order_items',b,'duplicate_transfer',a)
    change('transfer_orders',1864,'duplicate_transfer',1863)
    # Never infer missing physical goods from an aborted or incomplete count.
    incomplete=[]
    for i,task,planned in c.execute("select id,taskId,plannedCount from inventory_task where status='canceled' order by id").fetchall():
        p,sc,n,m,s,u=c.execute("""select count(snapshotStatus),count(*) filter(where scanStatus='scanned'),
        count(*) filter(where snapshotStatus is not null and checkStatus='normal'),
        count(*) filter(where snapshotStatus is not null and checkStatus is not 'normal'),
        count(*) filter(where snapshotStatus is null and checkStatus='overData'),
        count(distinct case when snapshotStatus is not null then rfid end)
        from inventory_task_detail where taskId=? and deleted_at is null""",(task,)).fetchone()
        if p!=planned or p!=u:
            incomplete.append(i)
            continue
        fields=dict(scannedCount=sc,normalCount=n,missingCount=m,surplusCount=s)
        existing=row('inventory_task',i)
        if any(existing[k]!=v for k,v in fields.items()):
            change('inventory_task',i,'snapshot_counts',p,**fields)
    assert len(incomplete)==19 and len([r for r in edits if r[0]=='inventory_task'])==35
    assert c.execute("""select count(*) from (select operation_type,status_from,location_from_id,
      lag(status_to) over w prev,lag(location_to_id) over w loc from stock_movement window w as(partition by rfid order by id))
      where operation_type<>'Inbound' and (status_from is not prev or location_from_id is not loc)""").fetchone()==(0,)
    for order in ('id desc','created_at desc,id desc'):
        assert c.execute(f"""select count(*),sum(m.id is null or i.status is not m.status_to or
        i.current_location_id is not m.location_to_id) from inventory i left join stock_movement m
        on m.id=(select id from stock_movement where rfid=i.rfid order by {order} limit 1)""").fetchone()==(123448,0)
    assert not c.execute("select 1 from stock_movement where log_source_id like 'consumable_log&tmp:%'").fetchone()
    assert not c.execute("""select 1 from TakeAndReturnLogDetail group by operationRecordId,rfid,type having count(*)>1""").fetchone()
    assert not c.execute("""select 1 from stock_movement where operation_type in ('Consume','ReturnUsed') group by log_source_id having count(*)>1""").fetchone()
    assert c.execute("select count(*) from stock_movement").fetchone()==(543606,)
    return edits,dict(changes=before, incomplete=incomplete, spd_lines={k:[e[-1] for e in v] for k,v in evidence.items()})

def run(out):
    if not __debug__: raise RuntimeError('assertions required')
    os.umask(0o077)
    root=out.parent
    source=root/'legacy-1558/legacy-repaired.sqlite'
    original=root/'legacy-1558/original.sqlite'
    view=root/'spd/view0.jsonl'
    manifest=source.with_suffix('.json')
    dest=out/source.name
    assert digest(source)==V1 and digest(manifest)==MANIFEST and digest(view)==SPD
    assert digest(original)==PINS['legacy-1558/original.sqlite']
    assert not dest.exists() and not dest.with_suffix('.json').exists()
    with TemporaryDirectory(dir=out) as tmp:
        work=Path(tmp)/'work.sqlite'
        with closing(sqlite3.connect(sealed(source),uri=True)) as src, closing(sqlite3.connect(work)) as c:
            src.backup(c)
            c.executescript('pragma temp_store=memory; pragma foreign_keys=on; begin immediate;')
            changes,proof=revise(c,view)
            c.commit()
            check(c)
            work=Path(tmp)/'snapshot.sqlite'
            with closing(sqlite3.connect(work)) as snapshot:
                c.backup(snapshot)
        work.chmod(0o400)
        prior=json.loads(manifest.read_text())
        edits=prior['edits']+changes
        actions=Counter(t+'.'+a for t,i,a,x in changes)
        print('Local second pass',actions,'dual order and movement continuity PASS',flush=True)
        reverse=restore_check(work,original,edits,Path(tmp)/'undo.sqlite')
        info=dict(inputs=dict(previous=V1,spd=SPD,original=PINS['legacy-1558/original.sqlite']),output=digest(work),
                  second_pass=actions,reverse=reverse)
        print(json.dumps(info,indent=2),flush=True)
        with (out/'历史修复前后.json').open('x') as f: json.dump(proof,f,ensure_ascii=False,indent=2)
        with dest.with_suffix('.json').open('x') as f: json.dump(dict(info,edits=edits),f)
        os.link(work,dest)

if __name__=='__main__':
    run(Path(sys.argv[1]).resolve(strict=True))
