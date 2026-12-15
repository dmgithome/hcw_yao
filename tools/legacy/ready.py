"""Build a separate, offline Yao trial database and a masked exception list."""
from contextlib import closing
from pathlib import Path
from collections import Counter,defaultdict
import os,sys,json,sqlite3,csv,tempfile
from supplement import masked,readview,PINS_EXTRA
from reconcile import digest,sealed,check
from test_legacy import FINAL
HERE=Path(__file__).resolve().parent

def seed(c,root):
    assert digest(root/'spd/view2.jsonl')==PINS_EXTRA['spd/view2.jsonl']
    bykey={}
    for i,no,raw in c.execute('select id,orderNo,rfids from returnOrder'):
        for t in json.loads(json.loads(raw)):
            bykey[masked(no),masked(t)]=(i,no,t)
    assert len(bykey)==324
    lookup={}
    for column in ('code','unit','batch'):
        vals={masked(x):x for x, in c.execute(f"""select {column} from inboundAndReturnDetail union
                 select {column} from inventory union select {column} from pendingInboundOrder""") if x}
        lookup[column]=vals
    receipts=[]
    stats=Counter()
    for line,row in readview(root,2):
        tag,dt,doc,code,batch,n,unit,*_=row
        if not tag:
            stats['blank_tag']+=1
            receipts.append(('out','masked-'+doc,dt,'SPD 退库缺少标签',json.dumps({'line':line,'masked':row})))
            continue
        if (doc,tag) not in bykey:
            assert dt<'2025-12-08'
            stats['before_scope']+=1
            continue
        _,no,t=bykey.pop((doc,tag))
        assert unit in lookup['unit']
        source=dict(rfid=t,quantity=float(n),unit=lookup['unit'][unit],code=lookup['code'].get(code),
                    batch=lookup['batch'].get(batch),line=line)
        # No guessed identifiers. Unknown values remain null and cannot pass the stock match.
        receipts.append(('out',no,dt,'',json.dumps(dict(items=[source],masked=row))))
        stats['requested']+=1
    assert not bykey and stats=={'blank_tag':209,'requested':324,'before_scope':3}
    c.executemany('insert into legacy_spd_inbox(kind,order_no,at,reason,body) values(?,?,?,?,?)',receipts)
    assert c.execute('select count(*),count(requested),sum(reason<>"") from legacy_return_check').fetchone()==(324,324,324)
    held=c.execute("""select id,count(*),min(requested),min(units),reason from legacy_return_check
                        where inventory_id is not null group by id,reason order by id""").fetchall()
    assert [(i,n,q,u) for i,n,q,u,_ in held if i in (94,129)]==[(94,1,22,1),(129,1,84,1)]
    return stats

def run(folder):
    if not __debug__:raise RuntimeError('assertions required')
    os.umask(0o077)
    src=folder/'legacy-repaired.sqlite'
    assert digest(src)==FINAL
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work=Path(tmp)/'sealed.sqlite'
        with closing(sqlite3.connect(sealed(src),uri=True)) as source,closing(sqlite3.connect(Path(tmp)/'test',uri=True)) as db:
            source.backup(db)
            db.executescript((HERE/'legacy.sql').read_text())
            db.execute('begin immediate')
            stats=seed(db,folder.parent)
            db.commit()
            check(db)
            print('Seeded SPD evidence:',dict(stats))
            for name,sql in [
              ('退库待核','select id as 待办ID,row_number() over(partition by id order by tag) as 项次,requested as 申请数量,inventory_id as 库存ID,units as 库存件数,reason as 核对原因 from legacy_return_check order by id,项次'),
              ('待入库已有库存',"""select p.id as 待办ID,i.id as 库存ID,p.unit as 待办单位,i.unit as 库存单位,
                  case when p.unit<>i.unit then '单位不同' else '需核实入退库顺序' end as 核对原因
                  from pendingInboundOrder p join inventory i using(rfid) where p.type='pending' order by p.id"""),
              ('连续取用',"""select d.operationRecordId as 取用单ID,d.id as 明细ID,m.id as 流水ID,m.created_at as 记录时间,
                m.location_from_id as 原库位,m.location_to_id as 目标库位,
                case when d.operationRecordId in(6099,13333) then '同门同批疑似补传' when m.location_from_id=m.location_to_id then '同地再次取用' else '异地再次取用' end as 核对原因
                from stock_movement m join TakeAndReturnLogDetail d on d.id=cast(substr(m.log_source_id,24) as integer) and m.log_source_id='take_and_return_detail&'||d.id
                where m.operation_type='Take' and m.status_from='taken' order by m.id"""),
              ('消耗后退库',"""select m.id as 退库流水ID,a.id as 归档ID,m.created_at as 退库时间,
                    json_extract(a.snapshot,'$.status') as 当时归档状态,m.status_from as 去重后前序状态
                    from stock_movement m join inventory_archive a on a.rfid=m.rfid and a.archived_at=m.created_at
                    where m.operation_type='ReturnSupplier' and m.status_from='consumed'"""),
              ('取消盘点缺计划快照',"""select t.id as 盘点ID,t.plannedCount as 计划数,t.scannedCount as 原扫描数,count(d.snapshotStatus) as 现存计划行
                   from inventory_task t left join inventory_task_detail d on d.taskId=t.taskId and d.deleted_at is null
                   where t.status='canceled' group by t.id having count(d.snapshotStatus)<>t.plannedCount order by t.id""")]:
                cur=db.execute(sql)
                rows=cur.fetchall()
                with (folder/(name+'.csv')).open('w',encoding='utf-8-sig',newline='') as f:
                    w=csv.writer(f)
                    w.writerow([r[0] for r in cur.description])
                    w.writerows(rows)
                print(name,len(rows))
            with closing(sqlite3.connect(work)) as prepared:db.backup(prepared)
        work.chmod(0o400)
        target=folder/'legacy-ready.sqlite'
        if target.exists():
            if digest(target)!=digest(work):raise ValueError('existing trial differs, choose a new directory')
        else:os.link(work,target)
        print('Trial',digest(work))
if __name__=='__main__':run(Path(sys.argv[1]).resolve(strict=True))
