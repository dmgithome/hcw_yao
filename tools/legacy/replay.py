"""Replay every stored event in an isolated legacy database, with a second independent inventory comparison."""
from contextlib import closing
import json
import sqlite3
import sys
import os
import tempfile
from pathlib import Path
from reconcile import sealed, digest
from test_legacy import PIN,V2,FINAL

def exercise(root):
    if not __debug__: raise RuntimeError('assertions required')
    source=root/'legacy-repaired.sqlite'
    assert digest(source) in (PIN,V2,FINAL)
    final=digest(source)==FINAL
    os.umask(0o077)
    with tempfile.TemporaryDirectory(dir=root) as temp, closing(sqlite3.connect(Path(temp)/'db.sqlite',uri=True)) as db:
        with closing(sqlite3.connect(sealed(source),uri=True)) as src:
            src.backup(db)
        db.executescript(Path(__file__).with_name('legacy.sql').read_text())
        db.execute('attach ? as ref',(sealed(source),))
        db.execute('pragma temp_store=memory')
        total=0
        inputs=db.execute('select code,rfid,type,creat_time from ref.consumableLog order by creat_time,id')
        while True:
            rows=inputs.fetchmany(250)
            if not rows:break
            db.execute("""INSERT INTO legacy_event(code,rfid,kind,at,existing_only)
                        SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),
                        json_extract(value,'$[3]'),0 FROM json_each(?) ORDER BY key""",(json.dumps(rows),))
            total+=len(rows)
        assert total==(121365 if final else 121208) and db.total_changes==0
        for t in ['inventory','consumableLog','stock_movement']:
            assert db.execute('select count(*) from main.'+t).fetchone()==db.execute('select count(*) from ref.'+t).fetchone()
            assert not db.execute('select * from main.'+t+' except select * from ref.'+t).fetchone()
        print('PASS: replayed',total,'stored events in SQLite. No stock, movement or event changes.',flush=True)
        # Failure reporting includes events without stock history, separate from those no longer on hand.
        db.execute("""create temp table missing as select l.rfid,min(l.creat_time) first_event,
          max(l.creat_time) last_event,count(*) n from main.consumableLog l where not exists
          (select 1 from main.stock_movement m where m.log_source_id='consumable_log&'||l.id) group by l.rfid""")
        summary=db.execute("""select case when a.id is not null then 'archived'
                   when p.type='pending' then 'pending' else 'no_pending' end bucket,
                   count(*),sum(m.n),sum(m.first_event>=p.created_at),sum(m.first_event<a.archived_at)
                   from missing m left join main.inventory_archive a using(rfid)
                   left join main.pendingInboundOrder p on p.rfid=m.rfid and p.deleted_at is null group by 1""").fetchall()
        assert sum(x[1] for x in summary)==(4574 if final else 4424) and sum(x[2] for x in summary)==(4633 if final else 4476)
        print('Tags / events / after pending created / before archive:',summary)
        print('Pending rows / pending with consumption / same warehouse name:',
              db.execute("""select count(*),count(m.rfid),
              sum(m.rfid is not null and exists(select 1 from main.SmartCabinetBinding b where b.rpName=p.rpNameTo))
              from main.pendingInboundOrder p left join missing m using(rfid) where p.type='pending'
              and p.deleted_at is null""").fetchone())
        db.rollback()
    assert digest(source) in (PIN,V2,FINAL)

if __name__=='__main__':
    exercise(Path(sys.argv[1]).resolve(strict=True))
