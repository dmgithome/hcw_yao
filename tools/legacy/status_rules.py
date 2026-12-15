"""Reconstruct a pre-return state using real archive rows in a separate disconnected test database."""
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

def check_rules(seed,start,login,call,request,actor,cab):
    assert __debug__ and Path('/.dockerenv').exists() and Path.cwd()==Path('/demo')
    assert os.statvfs('/db.sqlite').f_flag & os.ST_RDONLY
    for version in ('raw','fixed'):
        with TemporaryDirectory(dir='/demo') as tmp:
            db=Path(tmp)/'rules.sqlite'
            with closing(sqlite3.connect(db,isolation_level=None)) as c:
                seed.backup(c)
                if version=='fixed': c.executescript(Path('/test/legacy.sql').read_text())
                one=lambda sql,*args:c.execute(sql,args).fetchone()[0]
                def status(t):return one('select status from inventory where rfid=?',t)
                snapshots=[json.loads(row[0]) for row in c.execute('select snapshot from inventory_archive where id in (75,76) order by id')]
                assert len(snapshots)==2 and all(r['status']=='usedReturn' for r in snapshots)
                columns=[col[1] for col in c.execute('pragma table_info(inventory)')]
                events=[]
                # Rewind just the two lines on this disposable clone. The last distinct SPD event was consumption.
                c.execute("delete from stock_movement where id in(50212,50213)")
                c.execute("delete from inventory_archive where id in(75,76)")
                for row in snapshots:
                    tag=row['rfid']
                    cycle=c.execute("""select id,rfid,type,creat_time,code from consumableLog
                         where rfid=? order by creat_time""",(tag,)).fetchall()
                    assert [e[2] for e in cycle]==[0,1,0]
                    assert one('select status_to from stock_movement where rfid=? order by id desc limit 1',tag)=='consumed'
                    assert one('select count(*) from stock_movement where log_source_id=?','consumable_log&'+str(cycle[1][0]))==1
                    row['status']='consumed'
                    c.execute("insert into inventory("+','.join(columns)+") values("+','.join('?' for _ in columns)+")",
                              tuple(row[k] for k in columns))
                    events.append(cycle[1])
                tags=[r['rfid'] for r in snapshots]
                def counts():
                    return tuple(one('select count(*) from '+table) for table in ('stock_movement','inventory_archive',
                          'inboundAndReturnOrder','inboundAndReturnDetail','inventory','consumableLog'))
                body=dict(type='noOrder',list=[dict(rfid=t) for t in tags],userID=actor,reason='nearExpiry')
                with start(version,db):
                    login()
                    base=counts()
                    call('stock/createReturnOrder',body,500 if version=='raw' else 409)
                    assert counts()==base
                    if version=='raw':
                        for i,t,k,at,code in events:
                            result=request('offline/old_refund',dict(id=i,rfid=t,type=k,ts=at))
                            assert result==0 and status(t)=='usedReturn'
                        assert counts()==base
                        call('stock/createReturnOrder',body)
                        assert [a-b for a,b in zip(counts(),base)]==[2,2,1,2,-2,0]
                        print('RAW: both consumed tags refused at first. Replayed prior refunds 3419 and 2234 changed both to usedReturn with NO extra movement. No-order return accepted.')
                    else:
                        data=[dict(rfid=t,type=k,eventTime=at,code=code) for i,t,k,at,code in events]
                        c.execute('update offline_feed set batch=?',(json.dumps(data),))
                        res=call('system/triggerViewFetch',{'types':['consume'],'from':'2025-12-08 00:00:00'})['items']['consume']
                        assert res['total']==2 and res['applied']==0 and all(status(t)=='consumed' for t in tags)
                        call('stock/createReturnOrder',body,409)
                        for t in tags:
                            c.execute("update inventory set status='usedReturn' where rfid=?",(t,))
                            call('stock/createReturnOrder',dict(body,list=[dict(rfid=t)]),409)
                        assert counts()==base
                        print('FIXED: both old refunds ignored. Both tags refused for return even with a forced stale usedReturn state. No business row added or removed.')
                    t,loc=c.execute("select rfid,current_location_id from inventory where status='taken' order by id limit 1").fetchone()
                    room=one("select min(id) from locations where type='room' and is_active=1 and id<>?",loc)
                    assert room and loc
                    def take(tag):
                        return dict(userID=actor,cabinetID=cab,openDoorTime='2026-12-15 15:50:01',closeDoorTime='2026-12-15 15:50:02',
                                    to_location_id=room,takeList=[dict(rfid=tag)],returnList=[])
                    def checkouts():
                        return (one('select count(*) from TakeAndReturnLog'),one('select count(*) from TakeAndReturnLogDetail'),
                            one('select count(*) from stock_movement'),one('select current_location_id from inventory where rfid=?',t))
                    old=checkouts()
                    if version=='raw':
                        call('stock/createTakeAndReturnLog',take(t))
                        assert checkouts()==(old[0]+1,old[1]+1,old[2]+1,room)
                        print('RAW: a second take of an already taken tag changed location and added a take.')
                    else:
                        for state in ('taken','consumed','usedReturn'):
                            sample=t if state=='taken' else one('select rfid from inventory where status=? limit 1',state)
                            call('stock/createTakeAndReturnLog',take(sample),409)
                            assert checkouts()==old
                        print('FIXED: taken, consumed and usedReturn cannot be taken. No extra order, detail, movement or location change.')
