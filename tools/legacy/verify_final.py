"""Independent checks of the sealed rehearsal, original snapshot and SPD evidence. No DB writes."""
from contextlib import closing
from pathlib import Path
from collections import Counter
import sqlite3,json,sys,os
from reconcile import sealed,digest,PINS
from supplement import readview,masked,PINS_EXTRA
from test_legacy import FINAL

def verify(folder):
    if not __debug__:raise RuntimeError('assertions required')
    os.umask(0o077)
    root=folder.parent
    raw=root/'legacy-1558/original.sqlite'
    ready=folder/'legacy-ready.sqlite'
    src=folder/'legacy-repaired.sqlite'
    assert digest(raw)==PINS['legacy-1558/original.sqlite'] and digest(src)==FINAL
    assert digest(ready)=='cb6432c7341ebcf7e4cc411e197c72f0d4a85deed67dc5c52f461479d70d1de9'
    for name,pin in PINS_EXTRA.items():assert digest(root/name)==pin
    with closing(sqlite3.connect(sealed(src),uri=True)) as db:
        db.execute('attach ? as raw',(sealed(raw),))
        db.execute('attach ? as trial',(sealed(ready),))
        db.executescript('pragma query_only=on;pragma temp_store=memory;')
        def rows(sql):return db.execute(sql).fetchall()
        def one(sql):return db.execute(sql).fetchone()[0]
        for schema in ('main','trial'):
            assert one(f'pragma {schema}.integrity_check')=='ok'
            assert not rows(f'pragma {schema}.foreign_key_check')
        assert set(rows('select * from main.sqlite_master'))==set(rows('select * from raw.sqlite_master'))
        tables=rows("select name from main.sqlite_master where type='table'")
        assert len(tables)==347
        for name, in tables:
            sql='select rowid,* from %s."'+name.replace('"','""')+'" order by rowid'
            a,b=db.execute(sql%'main'),db.execute(sql%'trial')
            while True:
                batch=a.fetchmany(2000)
                assert batch==b.fetchmany(2000),name
                if not batch:break
        print('PASS 347 original tables identical across corrected and trial files. Schema matches unmodified field copy before SQL patch.',flush=True)
        assert one("""select count(*) from inventory i join raw.inventory r using(id) where i.rfid=r.rfid and i.number is r.number
               and i.current_location_id is r.current_location_id and i.cabinetID is r.cabinetID""")==123448
        assert rows("select r.status,i.status,count(*) from inventory i join raw.inventory r using(id) where i.status is not r.status group by 1,2")==[('usedReturn','consumed',61)]
        for order in ('id desc','created_at desc,id desc'):
            assert one(f"""select count(*) from inventory i left join stock_movement m
                on m.id=(select id from stock_movement where rfid=i.rfid order by {order} limit 1)
                where m.id is null or i.status is not m.status_to or i.current_location_id is not m.location_to_id""")==0
        assert one("""select count(*) from (select operation_type,status_from,location_from_id,
          lag(status_to) over w prev,lag(location_to_id) over w loc from stock_movement window w as(partition by rfid order by id))
          where operation_type<>'Inbound' and (status_from is not prev or location_from_id is not loc)""")==0
        assert one("select count(*) from stock_movement where coalesce(log_source_id,'')='' or log_source_id like 'consumable_log&tmp:%'")==0
        for table,expr in [('TakeAndReturnLogDetail',"'take_and_return_detail&'||d.id"),
           ('inboundAndReturnDetail',"'inbound_and_return_detail&'||d.id"),
           ('transfer_order_items d join transfer_orders h on h.id=d.transfer_order_id',"'transfer_pda&'||h.orderNo||'&'||d.rfid")]:
            source=table+' d' if ' ' not in table else table
            assert one(f"""select count(*) from {source} where 1<>(select count(*) from stock_movement m
                  indexed by stock_movement_log_source_id_index where m.log_source_id={expr} and m.rfid=d.rfid)""")==0
        assert one("""select count(*) from TakeAndReturnLog h where
            h.takedNum<>(select count(*) from TakeAndReturnLogDetail d where d.operationRecordId=h.id and d.type='take')
            or h.returnNum<>(select count(*) from TakeAndReturnLogDetail d where d.operationRecordId=h.id and d.type='return')""")==0
        print('PASS 123448 tags unchanged in quantity, warehouse and location, 61 status corrections, both sorts agree, no broken ledger chains or missing detail links.',flush=True)
        start=one("select value from sysconfig where name='view_fetch_begin_time'")
        logs=Counter((masked(t),dt,str(k),masked(code)) for t,dt,k,code in db.execute("select rfid,creat_time,type,code from consumableLog"))
        early=Counter((t,dt[:19],k,code) for _,(t,dt,k,code,*_) in readview(root,0) if dt[:19]>=start)
        late=Counter(tuple(r[2].split('|')) for r in json.loads((root/'legacy-v2/verify/matched.json').read_text()) if r[0]=='2')
        assert len(early)==121145 and len(late)==220 and logs==early+late and set(logs.values())=={1}
        print('PASS 121145 SPD events in initial window + 220 specifically verified = 121365 unique local events.')
        incoming=Counter((t,n) for _,(t,dt,n,*_) in readview(root,1) if dt[:19]>=start)
        local=Counter((masked(t),masked(n)) for t,n in db.execute('select rfid,orderNo from pendingInboundOrder'))
        assert len(incoming)==126674 and not (incoming-local) and len(local-incoming)==318
        print('PASS 126674 unique SPD inbound order/tag pairs matched. Remaining local-only pairs: 318.')
        assert rows("select count(*),sum(reason<>''),count(requested) from trial.legacy_return_check")==[(324,324,324)]
        print('PASS 324 supplier items carry requested amounts and remain on hold.')
        assert one('select count(*) from trial.legacy_spd_inbox where reason<>""')==209
        for name,info in json.loads((folder/'脚本校验.json').read_text()).items():
            assert digest(folder/'修复版源码'/name)==info.get('patched',info.get('sha256'))
        print('PASS all exported script and SQL digests.')
if __name__=='__main__':verify(Path(sys.argv[1]).resolve(strict=True))
