"""Only accept the sealed local artifacts. Build a fresh database, never open a field database for writing."""
from collections import Counter,defaultdict
from contextlib import closing
from tempfile import TemporaryDirectory
from pathlib import Path
import csv,json,sqlite3,sys,os
from reconcile import check,restore_check,digest,sealed,PINS
from history import ref,SPD
from test_legacy import V2

PINS_EXTRA={
 'legacy-v2/legacy-repaired.sqlite':V2,
 'legacy-v2/legacy-repaired.json':'5dde208b5038d4b0a569148a2ba56b6fb20db5ce07fd78949055b718f1b73cc7',
 'legacy-v2/verify/matched.json':'fff262e12d798790def178b5cae62a64979588985295a8e77beb92fbfb14d0e6',
 'spd/view0.jsonl':SPD,
 'spd/view1.jsonl':'4651376476236c8f193eca100570787844da143086aaed5ef8bee1f8ef746b47',
 'spd/view2.jsonl':'564f2c37aea2074465cf8cf73ca8db50276fafcfa345c2af7928c0c551b0e54d',
 'spd/逐笔核对/05-待入库已有库存.csv':'eb031f9bfdf7136d0ea41a72c014160187abaf0b34e847933d1351da23d55508',
 'legacy-1558/original.sqlite':PINS['legacy-1558/original.sqlite']
}
def masked(x):
    return ref(x) if x else ''
def readview(root,j):
    with (root/f'spd/view{j}.jsonl').open() as inp:
        next(inp)
        for n,line in enumerate(inp,2):
            yield n,json.loads(line)

def apply(c,root):
    changes=[]
    matches=json.loads((root/'legacy-v2/verify/matched.json').read_text())
    assert Counter(r[0] for r in matches)=={'0':157,'1':140,'2':220}
    assert len({(r[0],r[1]) for r in matches})==517
    want={int(r[1]) for r in matches if r[0]=='0'}
    events={n:r for n,r in readview(root,0) if n in want}
    want={int(r[1]) for r in matches if r[0]=='1'}
    inbound={n:r for n,r in readview(root,1) if n in want}
    late={i:'|'.join([ref(t),at,str(k),ref(code)]) for i,t,at,k,code in c.execute(
        "select id,rfid,creat_time,type,code from consumableLog where creat_time>'2026-12-15 12:35:17'")}
    assert late=={int(i):key for group,i,key in (r for r in matches if r[0]=='2')}
    # Match the inbound detail to its own stock lifecycle, including returns followed by re-inbound.
    c.execute("""create temp table correct_cab as select d.id as did,h.id as hid,h.cabinetID as head,d.cabinetID as old,
       coalesce(json_extract(a.snapshot,'$.cabinetID'),i.cabinetID) as actual,
       coalesce(a.code,i.code)=d.code and coalesce(a.batch,i.batch)=d.batch as exact
      from inboundAndReturnDetail d join inboundAndReturnOrder h on h.id=d.inboundOutboundOrderID
      left join inventory i on i.rfid=d.rfid
      left join inventory_archive a on a.id=(select id from inventory_archive x where x.rfid=d.rfid and x.archived_at>=h.time
        order by x.archived_at,x.id limit 1)
      where h.operationType='inbound' and cast(h.cabinetID as integer)<>d.cabinetID""")
    assert c.execute("""select count(*),count(distinct hid),sum(head='2' and old=1 and actual=2 and exact)
          from correct_cab""").fetchone()==(31285,482,31285)
    changes.extend(('inboundAndReturnDetail',did,'warehouse',hid) for did,hid in c.execute('select did,hid from correct_cab order by did'))
    assert c.execute('update inboundAndReturnDetail set cabinetID=2 where id in (select did from correct_cab)').rowcount==31285
    # Re-examine the cases previously held solely for the warehouse discrepancy.
    with (root/'spd/逐笔核对/05-待入库已有库存.csv').open(encoding='utf-8-sig') as f:
        for r in list(csv.reader(f))[1:]:
            if r[5]!='库存与明细柜号不同':continue
            pid,iid,hid,did=map(int,r[:4])
            assert c.execute("""select count(*) from pendingInboundOrder p join inventory i using(rfid)
               join inboundAndReturnDetail d using(rfid) join inboundAndReturnOrder h on h.id=d.inboundOutboundOrderID
               join SmartCabinetBinding b on b.rpName=p.rpNameTo join correct_cab a on a.did=d.id
               where p.id=? and i.id=? and h.id=? and d.id=? and p.type='pending' and p.deleted_at is null
               and p.code=i.code and i.code=d.code and p.batch=i.batch and i.batch=d.batch
               and p.unit=i.unit and i.unit=d.unit and p.quantity=i.number and i.number=d.number
               and b.id=d.cabinetID and i.cabinetID=b.id and h.orderType='noOrder' and p.created_at<=h.time
               and i.status='consumed' and not exists(select 1 from inventory_archive where rfid=p.rfid)""",(pid,iid,hid,did)).fetchone()==(1,)
            c.execute("update pendingInboundOrder set type='completed',cabinetID=2 where id=?",(pid,))
            changes.append(('pendingInboundOrder',pid,'warehouse_confirmed',did))
    assert len(changes)==31296
    for group,raw,*r in sorted(matches,key=lambda x:(x[0],x[3] if x[0]!='2' else '',int(x[1]))):
        line=int(raw)
        if group=='0':
            tag,dt,k,code=r
            assert tag and code and events[line][:4]==[ref(tag),dt,k,ref(code)]
            assert not c.execute("select 1 from inventory where rfid=?",(tag,)).fetchone()
            assert not c.execute("select 1 from consumableLog where rfid=? and creat_time=?",(tag,dt[:19])).fetchone()
            cur=c.execute("""insert into consumableLog(rfid,creat_time,type,code,created_at,updated_at)
                values(?,?,?,?,'2026-12-15 16:41:57','2026-12-15 16:41:57')""",(tag,dt[:19],int(k),code))
            changes.append(('consumableLog',cur.lastrowid,'spd_log_only',line))
        if group=='1':
            tag,dt,no,code,batch,q,unit,rp,expiry,made,name,spec,warehouse=r
            assert inbound[line]==[ref(tag),dt,ref(no),ref(code),masked(batch),q,ref(unit),masked(rp),masked(expiry),masked(made)]
            assert float(q).is_integer() and int(float(q))>0 and no and tag and name
            assert not c.execute('select 1 from pendingInboundOrder where rfid=?',(tag,)).fetchone()
            # Exactly one matching first receipt in the four original no-order documents.
            candidates=c.execute("""select d.id,h.time,h.id from inboundAndReturnDetail d join inboundAndReturnOrder h
             on h.id=d.inboundOutboundOrderID join SmartCabinetBinding b on b.id=d.cabinetID
             where h.operationType='inbound' and h.orderType='noOrder' and h.id in (26,27,28,29)
             and d.rfid=? and d.code=? and d.batch=? and d.number=? and d.unit=? and b.rpName=?
             and d.cabinetID=2 and substr(d.expiryDate,1,10)=? and substr(d.productionDate,1,10)=?
             and h.time>=? and not exists(select 1 from inboundAndReturnDetail x join inboundAndReturnOrder y
                on x.inboundOutboundOrderID=y.id where x.rfid=d.rfid and y.operationType='inbound' and y.time<h.time)
             """,(tag,code,batch,int(float(q)),unit,warehouse,expiry[:10],made[:10],dt[:19])).fetchall()
            assert len(candidates)==1,line
            did,stamp,hid=candidates[0]
            cur=c.execute("""insert into pendingInboundOrder(orderNo,rfid,code,batch,quantity,unit,rpCodeTo,expiryDate,
               productionDate,name,spec,rpNameTo,cabinetID,type,created_at,updated_at)
               values(?,?,?,?,?,?,?,?,?,?,?,?,2,'completed',?,?)""",
               (no,tag,code,batch,int(float(q)),unit,rp,expiry[:10],made[:10],name,spec,warehouse,dt[:19],stamp))
            changes.append(('pendingInboundOrder',cur.lastrowid,'spd_already_received',[line,did]))
    assert c.execute('select count(*) from consumableLog').fetchone()==(121365,)
    assert c.execute("select count(*) from pendingInboundOrder where type='pending'").fetchone()==(4640,)
    assert c.execute("select count(*) from pendingInboundOrder where type='pending' and rfid in(select rfid from inventory)").fetchone()==(5,)
    assert not c.execute('select 1 from consumableLog group by rfid,creat_time,type having count(*)>1').fetchone()
    assert not c.execute("""select 1 from inboundAndReturnOrder h join inboundAndReturnDetail d on h.id=d.inboundOutboundOrderID
        where h.operationType='inbound' and cast(h.cabinetID as integer)<>d.cabinetID""").fetchone()
    for table in ('inventory','inventory_archive','stock_movement','returnOrder','sysconfig'):
        assert c.execute('select count(*) from main.'+table).fetchone()==c.execute('select count(*) from prior.'+table).fetchone()
        assert not c.execute('select * from main.'+table+' except select * from prior.'+table).fetchone()
    return changes

def run(out):
    if not __debug__:raise RuntimeError('assertions required')
    os.umask(0o077)
    root=out.parent
    source=root/'legacy-v2/legacy-repaired.sqlite'
    original=root/'legacy-1558/original.sqlite'
    dest=out/'legacy-repaired.sqlite'
    assert not dest.exists() and not dest.with_suffix('.json').exists()
    for name,pin in PINS_EXTRA.items():
        assert digest(root/name)==pin,name
    with TemporaryDirectory(dir=out) as tmp:
        work=Path(tmp)/'final.sqlite'
        with closing(sqlite3.connect(sealed(source),uri=True)) as src,closing(sqlite3.connect(Path(tmp)/'db',uri=True)) as c:
            src.backup(c)
            c.execute('attach ? as prior',(sealed(source),))
            c.executescript('pragma temp_store=memory; pragma foreign_keys=on; begin immediate;')
            changes=apply(c,root)
            c.commit()
            check(c)
            with closing(sqlite3.connect(work)) as snapshot:c.backup(snapshot)
        work.chmod(0o400)
        edits=json.loads(source.with_suffix('.json').read_text())['edits']+changes
        info=dict(inputs=PINS_EXTRA,output=digest(work),verified_afternoon=220,new_actions=Counter(a for t,i,a,x in changes))
        print(info['new_actions'],'same inventory/archive/movements/returns/cursors as second pass',flush=True)
        info['reverse']=restore_check(work,original,edits,Path(tmp)/'undo.sqlite')
        print(info['output'],info['reverse'],flush=True)
        with dest.with_suffix('.json').open('x') as f:json.dump(dict(info,edits=edits),f)
        os.link(work,dest)
if __name__=='__main__':
    run(Path(sys.argv[1]).resolve(strict=True))
