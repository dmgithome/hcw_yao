"""Rehearse ONLY the reviewed 2026-12-15 corrections in a NEW, legacy-schema file."""
from contextlib import closing
from collections import Counter
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / 'hcw-server/tests'))
from real_repair import candidates, digest

# All inputs must be the specific sealed snapshots used for adjudication.
PINS = {
    'original.sqlite': '6bd515c5a6965785c637db1024119d0328a68c2cdb91fe0ad76e3a2144b84265',
    'spd/reconciled.sqlite': '460cff9d825af3225e80702fc308a844077418ea30fe6e9cf535c68ee48eaa97',
    'legacy-1558/original.sqlite': '18b075863f8c39115f5f5c27fe927f45bdd405b5bc27abb461974384395fe135',
}
COLUMNS = {'inventory': ['status'], 'inboundAndReturnDetail': ['number'],
           'pendingInboundOrder': ['type','cabinetID'], 'stock_movement': ['log_source_id'],
           'consumableLog': []}

def sealed(path):
    if path.stat().st_mode & 0o222 or any(Path(str(path)+s).exists() for s in ['-wal','-journal','-shm']):
        raise ValueError('expected standalone read-only snapshot')
    return path.resolve().as_uri() + '?mode=ro&immutable=1'

def check(c):
    assert c.execute('pragma integrity_check').fetchall()[0][0] == 'ok'
    assert c.execute('pragma foreign_key_check').fetchone() is None

def restore_check(work, source, edits, tmp):
    # Undo on a separate disposable copy, never run against a live or modified DB.
    with closing(sqlite3.connect(sealed(work),uri=True)) as before, closing(sqlite3.connect(tmp,uri=True)) as c:
        before.backup(c)
        c.execute('attach ? as src', (sealed(source),))
        c.execute('begin immediate')
        allowed=set(COLUMNS)|{'inventory_task','TakeAndReturnLog','TakeAndReturnLogDetail','transfer_order_items','transfer_orders'}
        affected={t for t,_,_,_ in edits}
        assert affected<=allowed
        for table in sorted(affected):
            ids = {(rid,) for t,rid,action,target in edits if t==table}
            c.execute('create temp table undo(id integer primary key)')
            c.executemany('insert into undo values(?)', ids)
            c.execute(f'delete from main.{table} where id in (select id from undo)')
            c.execute(f'insert into main.{table} select * from src.{table} where id in (select id from undo)')
            c.execute('drop table undo')
        c.execute("""update main.sqlite_sequence set seq=(select seq from src.sqlite_sequence
                     where name=main.sqlite_sequence.name) where name in ('stock_movement','consumableLog','pendingInboundOrder')""")
        c.commit()
        check(c)
        ddl = "select type,name,tbl_name,sql from %s.sqlite_master"
        assert set(c.execute(ddl%'src'))==set(c.execute(ddl%'main'))
        tables=c.execute("select name from src.sqlite_master where type='table'").fetchall()
        rows=0
        for name, in tables:
            sql='select rowid,* from %s."' + name.replace('"','""') + '" order by rowid'
            a,b=c.execute(sql%'src'),c.execute(sql%'main')
            while True:
                batch=a.fetchmany(1024)
                assert batch==b.fetchmany(1024),name
                if not batch: break
                rows+=len(batch)
        return dict(tables=len(tables), rows=rows, differences=0)

def run(root):
    if not __debug__: raise RuntimeError('assertions required')
    os.umask(0o077)
    noon,review,source=[root/name for name in PINS]
    for name,sha in PINS.items():
        sealed(root/name)
        assert digest(root/name)==sha
    dest=source.parent/'legacy-repaired.sqlite'
    manifest=dest.with_suffix('.json')
    if manifest.exists() or any(Path(str(dest)+s).exists() for s in ('','-wal','-shm','-journal')):
        raise ValueError('requires a new output')
    with tempfile.TemporaryDirectory(dir=source.parent) as tmp:
        work=Path(tmp)/'working.sqlite'
        with closing(sqlite3.connect(sealed(source),uri=True)) as src, closing(sqlite3.connect(work,uri=True)) as c:
            src.backup(c)
            c.execute('pragma temp_store=memory')
            c.execute('pragma foreign_keys=on')
            c.execute('attach ? as noon', (sealed(noon),))
            c.execute('attach ? as reviewed', (sealed(review),))
            c.execute('begin immediate')
            c.row_factory=sqlite3.Row
            links=list(candidates(c))
            c.row_factory=None
            assert len(set(x[0] for x in links))==len(set(x[2] for x in links))==len(links)==34388
            assert sum(x[0]>543035 for x in links)==6
            edits=[('stock_movement',mid,kind,new) for mid,old,new,kind in links]
            assert c.executemany('update stock_movement set log_source_id=? where id=? and log_source_id is ?',
                                  [(new,mid,old) for mid,old,new,_ in links]).rowcount==len(links)
            c.execute("""create temp table changes as select * from reviewed.hcw_spd_changes
                         where action<>'restore_event'""")
            c.execute('create unique index ch on changes(source_table,original_id)')
            c.execute("""create temp table newer as select rfid from main.stock_movement where id>543035
                         union select rfid from main.consumableLog where id>143069""")
            c.execute('create index recent on newer(rfid)')
            for t,cols in COLUMNS.items():
                ids='select original_id from changes where source_table=?'
                # Refuse if a row changed since noon or its tag has any new activity.
                assert not c.execute(f"""select * from main.{t} where id in ({ids})
                    except select * from noon.{t} where id in ({ids})""",(t,t)).fetchone()
                assert not c.execute(f"""select 1 from main.{t} where id in ({ids})
                    and rfid in (select rfid from newer)""",(t,)).fetchone()
                rows=c.execute('select * from changes where source_table=?',(t,)).fetchall()
                assert len(rows)==c.execute(f'select count(*) from main.{t} where id in ({ids})',(t,)).fetchone()[0]
                edits.extend(rows)
                archived=sum(x[2]=='archive' for x in rows)
                if archived:
                    assert t in ('stock_movement','consumableLog')
                    assert c.execute(f"delete from main.{t} where id in ({ids} and action='archive')",(t,)).rowcount==archived
                if cols:
                    fields=','.join(cols)
                    assert c.execute(f"""update main.{t} as a set ({fields})=
                        (select {fields} from reviewed.{t} b where b.id=a.id)
                        where id in ({ids} and action<>'archive')""",(t,)).rowcount==len(rows)-archived
                assert not c.execute(f"""select * from main.{t} where id in ({ids})
                    except select * from reviewed.{t} where id in ({ids})""",(t,t)).fetchone()
            # A newly generated movement ID from the noon copy is already in use now.
            # Let the afternoon DB allocate a fresh ID and keep its original sequence.
            mid,cid=c.execute("""select original_id,target_id from reviewed.hcw_spd_changes
                                 where action='restore_event'""").fetchone()
            keys=','.join(r[1] for r in c.execute('pragma main.table_info(stock_movement)') if r[1]!='id')
            cur=c.execute(f"""insert into main.stock_movement({keys}) select {keys} from reviewed.stock_movement
                           where id=? and log_source_id='consumable_log&'||? and rfid not in (select rfid from newer)
                           and not exists (select 1 from main.stock_movement where log_source_id='consumable_log&'||?)""",(mid,cid,cid))
            assert cur.rowcount==1 and cur.lastrowid>543707
            edits.append(('stock_movement',cur.lastrowid,'restore_event',cid))
            assert len(edits)==len({row[:2] for row in edits})==56863
            c.row_factory=sqlite3.Row
            assert next(candidates(c),None) is None
            c.row_factory=None
            assert c.execute("""select count(*) from main.inventory i left join main.stock_movement m
                    on m.id=(select max(id) from main.stock_movement where rfid=i.rfid)
                    where m.id is null or i.status is not m.status_to or i.current_location_id is not m.location_to_id""").fetchone()==(0,)
            assert not c.execute("""select 1 from main.stock_movement where operation_type='Inbound'
                      and coalesce(log_source_id,'')=''""").fetchone()
            assert not c.execute("""select 1 from main.consumableLog group by rfid,creat_time,type having count(*)>1""").fetchone()
            assert not c.execute("""select 1 from main.inboundAndReturnDetail d join main.inboundAndReturnOrder h
                      on h.id=d.inboundOutboundOrderID and h.operationType='inbound'
                      where not exists (select 1 from main.stock_movement m indexed by stock_movement_log_source_id_index where m.rfid=d.rfid and
                      m.operation_type='Inbound' and m.log_source_id='inbound_and_return_detail&'||d.id)""").fetchone()
            counts={t:c.execute('select count(*) from main.'+t).fetchone()[0] for t in COLUMNS}
            missing=c.execute("""select count(*) from main.consumableLog l where not exists
                        (select 1 from main.stock_movement m where m.log_source_id='consumable_log&'||l.id)""").fetchone()[0]
            assert missing==4476
            c.commit()
            check(c)
            print('Legacy ledger checks passed',counts,'unresolved events',missing,flush=True)
            # Snapshot committed pages, even when this host leaves a WAL open.
            work=Path(tmp)/'sealed.sqlite'
            with closing(sqlite3.connect(work)) as destdb:
                c.backup(destdb)
        work.chmod(0o400)
        reverse=restore_check(work,source,edits,Path(tmp)/'undo.sqlite')
        result=dict(inputs=PINS, output=digest(work), counts=counts, unresolved=missing, reverse=reverse,
                    actions=Counter(t+'.'+a for t,i,a,x in edits))
        print(json.dumps(result,indent=2),flush=True)
        with manifest.open('x') as f: json.dump(dict(result,edits=edits),f)
        os.link(work,dest)

if __name__=='__main__':
    run(Path(sys.argv[1]).resolve(strict=True))
