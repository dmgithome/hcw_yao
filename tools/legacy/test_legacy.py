"""Local API and storage regression on actual Yao 0.10.4 in an isolated disposable container."""
import os, sys, json, hashlib, secrets, socket, sqlite3, subprocess, shutil, tempfile, urllib.request
from pathlib import Path
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor

HERE=Path(__file__).resolve().parent
DB=Path('current.sqlite')
PIN='6f77d235c5e6df70244fb3d0382c8c14464a053019967ab8e3d4c9b26c97f729'

V2='97288588f56c46e2081c6e14d5c22b94e6c2afd9417b065171cc946d770bac77'

FINAL='a694067d605b7e20db983d5b2894ef392fbd839ca9afe1d8fd9b7e221b2f0192'

STOPPED='d2ce2e0985a9296b119596a6cfbbac368c527de30493e17438605f6533d9b01d'
STOPPED_READY='777f21f45eff15e80626b0f3044898da460ecc2d22afd13e0fc2db890946029a'

def host(folder, merged=False):
    import field
    from reconcile import digest,sealed
    from field import ROOT
    source=folder.resolve(strict=True)/'legacy-repaired.sqlite'
    sealed(source)
    pin=digest(source)
    assert __debug__ and (pin==FINAL or (merged and pin==STOPPED))
    os.umask(0o077)
    with tempfile.TemporaryDirectory(dir=source.parent) as d:
        tmp=Path(d)
        field.build(tmp)
        if merged:
            from merged_tests import overlay
            overlay(tmp, ROOT/'hcw_yao')
            (tmp/'merged').write_text('stopped' if pin==STOPPED else 'initial')
        trial=source.with_name('legacy-ready.sqlite')
        assert digest(trial)==(STOPPED_READY if pin==STOPPED else 'cb6432c7341ebcf7e4cc411e197c72f0d4a85deed67dc5c52f461479d70d1de9')
        with closing(sqlite3.connect(sealed(trial),uri=True)) as prepared:
            (tmp/'receipts').write_text(json.dumps(prepared.execute('select * from legacy_spd_inbox').fetchall()))
        fixes=json.loads(source.with_suffix('.json').read_text())['edits']
        (tmp/'refunds').write_text(json.dumps([i for t,i,k,_ in fixes if t=='inventory' and k=='status']))
        exe=field.site_capture.SITE/'yao'
        shutil.copyfile(exe,tmp/'yao')
        (tmp/'yao').chmod(0o700)
        assert digest(tmp/'yao')==json.loads((exe.parent/'sha256.json').read_text())['yao']
        # Only the pre-existing offline demo password hash is needed.
        seed=ROOT/'hcw-server/bin/field-demo/current.sqlite'
        with closing(sqlite3.connect(seed.as_uri()+'?immutable=1',uri=True)) as c:
            (tmp/'fixture').write_text(c.execute("select password from admin_user where id=1 and name='demo'").fetchone()[0])
        subprocess.run(['docker','run','--rm','--network','none','--log-driver=none',
            '-v',f'{tmp}:/seed:ro','-v',f'{source}:/db.sqlite:ro','-v',f'{HERE}:/test:ro',
            '-v',f'{ROOT}/hcw-server/tests/site_initial.py:/testbase/site_initial.py:ro',
            '-w','/demo','-e','TZ=Asia/Shanghai','-e','YAO_JWT_SECRET','python:3.13-slim',
            'python','-Bu','/test/test_legacy.py','--inside'],check=True,
            env=dict(os.environ,YAO_JWT_SECRET=secrets.token_hex(32)))
    assert digest(source)==pin

def call(path,body=None,expected=200):
    headers={'Content-Type':'application/json'}
    if TOKEN: headers['Authorization']='Bearer '+TOKEN
    req=urllib.request.Request('http://127.0.0.1:5099/api/'+path,json.dumps(body).encode(),headers)
    with urllib.request.urlopen(req,timeout=60) as r:
        data=json.load(r)
    status=data.get('status') if isinstance(data,dict) else None
    if status!=expected:
        raise AssertionError((path,'returned',status,'expected',expected))
    return data.get('data')

def request_json(path,body=None):
    req=urllib.request.Request('http://127.0.0.1:5099/api/'+path,json.dumps(body).encode() if body is not None else None,
        headers={'Authorization':'Bearer '+TOKEN,'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=60) as r: return json.load(r)

def start(version,database=DB):
    global TOKEN
    TOKEN=None
    if Path('legacy-app').exists(): shutil.rmtree('legacy-app')
    shutil.copytree('/seed/'+version,'legacy-app')
    # Routes and simulated SPD data only exist inside this disconnected test process.
    routes={'record':'log.operation.addInBoundAndReturnLog','sync':'schedules.consume.TriggerOnce',
            'pending':'schedules.consume.ApplyPending','returns':'schedules.spdPendingOrder.TxApplyReturn'}
    if version=='raw':
        routes['old_refund']='schedules.consume.applySingleConsumableRow'
    api=dict(name='Offline',version='0.0.1',group='offline',guard='bearer-jwt',paths=[
        dict(label=k,method='POST',path='/'+k,process='scripts.hv3.'+v,**{'in':[':payload']},
             out=dict(status=200,type='application/json')) for k,v in routes.items()])
    Path('legacy-app/apis/hv3/offline.http.yao').write_text(json.dumps(api))
    stub=Path('legacy-app/scripts/hv3/connect_db/db.js')
    # Exercise the original query builders against local, read-only views of our test feed.
    stub.write_text(stub.read_text().replace('new Query("spd_view")','new Query("default")'))
    if version=='fixed':
        Path('legacy-app/scripts/hv3/spd/spd.js').write_text("""
function queryStock(tags,binding) {
  const items=tags.split(",").map(rfid=>({rfid,code:"local-spd",batch:"test",quantity:8,unit:"test",name:"test",
    manufacturer:"test",productionDate:"2026-01-01",expiryDate:"2030-12-31"}));
  return {status:200,data:{items}};
}""")
    return original_yao(database)

def login():
    global TOKEN
    TOKEN=call("v1/amis/login",dict(userName='offline-legacy',password='Testing-Only.1'))['token']

def run():
    assert (Path.cwd()==Path('/demo') and Path('/.dockerenv').exists() and not DB.exists() and
            all(name=='lo' for _,name in socket.if_nameindex()) and os.statvfs('/db.sqlite').f_flag & os.ST_RDONLY)
    os.umask(0o077)
    merged=Path('/seed/merged').exists()
    stopped=merged and Path('/seed/merged').read_text()=='stopped'
    shutil.copy('/seed/yao','yao')
    shutil.copyfile('/db.sqlite',DB)
    c=sqlite3.connect(DB,isolation_level=None)
    one=lambda sql,*args:c.execute(sql,args).fetchone()[0]
    aid=c.execute("""insert into admin_user(name,password,roleID,deptID)
                     select 'offline-legacy',?,roleID,deptID from admin_user where roleID=1 and status='enabled'
                     and deleted_at is null order by id limit 1""",(Path('/seed/fixture').read_text(),)).lastrowid
    c.executescript("create table offline_feed(batch text);insert into offline_feed values('[]');")
    c.executescript("""
      create view spd_view_expend_forhcw as
      select json_extract(value,'$.code') as CODE,json_extract(value,'$.rfid') as RFID,
        json_extract(value,'$.type') as TYPE,json_extract(value,'$.eventTime') as CREATE_TIME
      from offline_feed,json_each(batch);
      create view spd_view_in_order_forhcw as
      select json_extract(value,'$.orderNo') as ORDER_CODE,json_extract(value,'$.code') as CODE,
        json_extract(value,'$.rfid') as rfid,json_extract(value,'$.batch') as BATCH,
        json_extract(value,'$.eventTime') as CREATE_DATE,json_extract(value,'$.quantity') as NUM,
        json_extract(value,'$.unit') as UNIT,json_extract(value,'$.name') as NAME,
        json_extract(value,'$.productionDate') as PRODUCTION_DATE,json_extract(value,'$.expiryDate') as EXPIRY_DATE,
        json_extract(value,'$.spec') as SPEC, json_extract(value,'$.rpCodeTo') as RP_CODE_TO,
        json_extract(value,'$.rpNameTo') as RP_NAME_TO from offline_feed,json_each(offline_feed.batch);
      create view spd_view_return_stock_order_forhcw as select * from spd_view_in_order_forhcw;
    """)
    centers=[r[0] for r in c.execute("select id from locations where type='center' and is_active=1")]
    room=one("select min(id) from locations where type='room' and is_active=1")
    cab=one("select min(id) from SmartCabinetBinding")
    code=one("""select subCode from AllConsumablesDictionary where deleted_at is null and subCode<>''
             and trim(manufacturer)<>'' and trim(unit)<>'' group by subCode having count(*)=1 limit 1""")
    def inbound(prefix,n):
        return dict(userID=aid,type='hasOrder',bindingId=cab,target_location_id=centers[0],
            items=[dict(rfid='local-'+prefix+'-'+str(i),code=code,cabinetID=cab,quantity=8 if i%2==0 else 2,
                        productionDate='2026-01-01',expiryDate='2030-01-01',batch='offline') for i in range(n)])
    def record():
        items=inbound('raw',106)['items']
        for item in items:item['cabinetID']=cab+1
        return call('offline/record',dict(userID=aid,cabinetID=cab,operationType='inbound',orderType=1,items=items))
    from status_rules import check_rules
    check_rules(c,start,login,call,request_json,aid,cab)
    with start('raw'):
        login()
        old_returns=request_json('stock/getReturnStockOrder?type=get')
        assert len(old_returns['data'])==100
        print('Field Yao pending returns returned',len(old_returns['data']),'orders')
        old=record()
        assert len(old['detailIdsByRfid'])==100
        assert one("select sum(number) from inboundAndReturnDetail where inboundOutboundOrderID=?",old['orderId'])==106
        print('Reproduced field writer: 106 tags -> 100 links, 106 units instead of 530')
    def schema():
        return set(c.execute("select type,name,tbl_name,sql from sqlite_master"))
    old_schema=schema()
    c.executescript(Path('/test/legacy.sql').read_text())
    if merged:c.executescript(Path('/test/receipts.sql').read_text())
    c.executemany('insert into legacy_spd_inbox values(?,?,?,?,?)',json.loads(Path('/seed/receipts').read_text()))
    def sync(rows,expected=200):
        c.execute('update offline_feed set batch=?',(json.dumps(rows),))
        result=call('system/triggerViewFetch',{'types':['consume'],'from':'2025-12-08 00:00:00'},expected)
        return result['items']['consume'] if expected==200 else None
    def counts():
        return [one('select count(*) from '+t) for t in ['inventory','inboundAndReturnOrder','inboundAndReturnDetail','consumableLog','stock_movement']]
    def state(tag): return one('select status from inventory where rfid=?',tag)
    def cursor(): return one("select value from sysconfig where name='lastupdateconsumedate'")
    route='stock/hasOrderInbound'
    with start('fixed'):
        login()
        from additional_tests import verify_readers,verify_sync
        verify_readers(c,request_json,544106 if stopped else 543708)
        new=record()
        assert len(new['detailIdsByRfid'])==106
        assert one("select sum(number) from inboundAndReturnDetail where inboundOutboundOrderID=?",new['orderId'])==530
        assert one('select count(*) from inboundAndReturnDetail where inboundOutboundOrderID=? and cabinetID=?',new['orderId'],cab)==106
        print('Fixed writer: 106 links, 530 units, 106 correct warehouses')
        request=urllib.request.Request('http://127.0.0.1:5099/api/stock/getWarehousingOrder?type=Get',
                                       headers={'Authorization':'Bearer '+TOKEN})
        with urllib.request.urlopen(request,timeout=60) as r:
            pending=json.load(r)['data']
        lines=[line for order in pending for item in order['children'] for line in item['children']]
        flags=[line for line in lines if line.get('requiresReview')]
        assert len(lines)==(642 if stopped else 299) and len(flags)==90
        assert len({r['id'] for r in flags})==90
        before=counts()
        for row in flags:
            payload=inbound('blocked',1)
            payload['items'][0]['rfid']=row['rfid']
            call(route,payload,409)
        assert counts()==before
        print(f'Pending API: {len(lines)} visible, all 90 with prior events marked and refused, no changes')
        real=c.execute("""select p.orderNo,p.rfid,p.code,p.quantity,p.batch,p.expiryDate,p.productionDate,b.id
             from pendingInboundOrder p join SmartCabinetBinding b on b.rpName=p.rpNameTo
             join AllConsumablesDictionary d on d.subCode=p.code and d.deleted_at is null and trim(d.manufacturer)<>'' and trim(d.unit)<>''
             where p.type='pending' and p.deleted_at is null and not exists (select 1 from consumableLog l where l.rfid=p.rfid)
             and not exists (select 1 from warehousingExclusion e where e.orderNo=p.orderNo and e.isRestored=0)
             and not exists (select 1 from inventory i where i.rfid=p.rfid)
             and p.quantity>0 limit 1""").fetchone()
        assert real
        no,rf,sub,qty,batch,expiry,made,bind=real
        payload=inbound('real',1)
        payload.update(bindingId=bind,orderNo=no)
        payload['items'][0].update(rfid=rf,code=sub,quantity=qty,batch=batch,expiryDate=expiry,productionDate=made,orderNo=no)
        call(route,dict(payload,orderNo='mismatch'),409)
        assert counts()==before
        mixed=dict(payload,items=payload['items']+[dict(payload['items'][0],rfid=flags[0]['rfid'])])
        rejected=call(route,mixed,409)
        assert rejected['committed']==0 and rejected['rfids']==[flags[0]['rfid']] and counts()==before
        call(route,payload)
        assert state(rf)=='inStock' and one("select type from pendingInboundOrder where rfid=? and orderNo=?",rf,no)=='completed'
        assert one("select number from inventory where rfid=?",rf)==qty
        print('Mixed batch rejected atomically with conflict list. One real pending order submitted in clone. Mismatched order refused')
        feed=verify_sync(c,call)
        for size in (100,106,501):
            data=inbound(str(size),size)
            before=counts()
            call(route,data)
            assert [a-b for a,b in zip(counts(),before)]==[size,1,size,0,size]
            assert one("""select count(*) from inboundAndReturnDetail d join inventory i using(rfid)
              join stock_movement m indexed by stock_movement_log_source_id_index
              on m.log_source_id='inbound_and_return_detail&'||d.id and m.rfid=d.rfid
              where d.inboundOutboundOrderID=(select max(id) from inboundAndReturnOrder)
              and i.number=d.number and d.number in (2,8)""")==size
            before=counts()
            call(route,data,409)
            assert counts()==before
            print('Inbound API, quantities, links and retry passed',size)
        c.execute("""create trigger fault before insert on stock_movement when NEW.rfid='local-err-103'
                   begin select raise(abort,'offline error'); end""")
        call(route,inbound('err',106),409)
        assert counts()==before
        c.execute("drop trigger fault")
        print('Injected movement failure rolled back the whole inbound order')
        tag='local-106-0'
        def ev(tag,t,k): return dict(rfid=tag,code=code,eventTime='2030-01-01 '+t,type=k)
        rows=[ev(tag,'08:15:00',0),ev(tag,'08:30:00',1),ev(tag,'09:01:00',0)]
        resp=sync(rows[::-1]+rows)
        print('Cycle applied/count/total/status',resp['applied'],resp['count'],resp['total'],state(tag))
        assert resp['applied']==3 and resp['count']==3 and state(tag)=='consumed'
        before=counts()
        assert sync([rows[1]])['applied']==0 and state(tag)=='consumed' and counts()==before
        assert cursor()==rows[2]['eventTime']
        sync([ev(tag,'09:12:00',1),ev(tag,'09:12:00',0)],500)
        sync([dict(rows[0],eventTime='2030-02-30 00:00:00')],500)
        assert counts()==before and cursor()==rows[2]['eventTime']
        print('Unordered consumption, refund, new charge, conflict, invalid date and replay passed')
        events=[ev('local-501-'+str(i),'09:15:00',0) for i in range(501)]
        assert sync(events)['applied']==501
        before=counts()
        assert sync(events)['count']==0 and counts()==before
        assert one("select count(*) from stock_movement where id>543708 and log_source_id like '%tmp:%'")==0
        print('501-event replay passed, no temporary movement keys')
        c.execute("""create trigger fault before insert on stock_movement when NEW.rfid='local-106-2'
                   begin select raise(abort,'offline error'); end""")
        events=[ev('local-106-'+str(i),'10:15:00',0) for i in [1,2]]
        old=cursor()
        sync(events,500)
        assert cursor()==old and counts()==before and state(events[0]['rfid'])=='inStock'
        c.execute('drop trigger fault')
        assert sync(events)['applied']==2
        print('SPD failure did not advance cursor or split ledger and stock. Retry passed')
        def door(second,takes,returns=()):
            stamp='2030-01-02 01:01:%02d'%second
            return dict(userID=aid,openDoorTime=stamp,closeDoorTime=stamp,cabinetID=cab,
                    to_location_id=room,takeList=[dict(rfid=t) for t in takes],
                    returnList=[dict(rfid=t) for t in returns])
        checkout='stock/createTakeAndReturnLog'
        labels=['local-100-'+str(i) for i in range(100)]
        take=door(1,labels[:2])
        with ThreadPoolExecutor(2) as pool:
            a,b=list(pool.map(lambda _:call(checkout,take),range(2)))
        assert a==b and len(a['detailIdsByRfid'])==2
        assert call(checkout,door(1,[labels[2]]))['recordId']!=a['recordId']
        call(checkout,door(1,[labels[0],labels[3]]),409)
        call(checkout,door(3,[labels[0]]),409)
        wrong=door(4,[],labels[:3])
        wrong['returnList'][0]['expected_current_location_id']=centers[0]
        call(checkout,wrong,409)
        assert all(state(t)=='taken' for t in labels[:3])
        call(checkout,door(5,[],labels[:3]))
        before=counts()
        assert call(checkout,take)==a and counts()==before
        assert all(state(t)=='inStock' for t in labels[:3])
        assert one("select count(*) from TakeAndReturnLog where operatorId=?",aid)==3
        print('Door concurrency, same-second disjoint batch, overlap, location conflict and replay after return passed')
        transfer='transfer/submit_from_pda'
        def move(tags,target):
            return dict(operator_id=aid,rfid_list=tags,to_location_id=target,device_id='demo')
        move1=call(transfer,move(labels[:2],centers[1]))
        move2=call(transfer,move(labels[:3],centers[2]))
        assert move1['order_count']==1 and move2['order_count']==2
        assert len(set(move1['transfer_order_ids']+move2['transfer_order_ids']))==3
        assert one("""select count(*) from transfer_order_items d join transfer_orders h on h.id=d.transfer_order_id
             join stock_movement m indexed by stock_movement_log_source_id_index
             on m.log_source_id='transfer_pda&'||h.orderNo||'&'||d.rfid where h.created_by=?""",aid)==5
        before=counts()
        call(transfer,move(labels[:3],centers[2]),400)
        assert counts()==before
        print('Transfer from two source locations, distinct references and invalid retry passed')
        if merged:
            from merged_tests import verify_receipts
            take_v2,original_v2=verify_receipts(c,request_json,inbound,door,move,centers,aid,flags)
        supplier='stock/hasOrderOutbound'
        returned=labels[4:7]
        completed=[dict(orderNo='offline',rfid=t,eventTime='2027-01-03 08:00:00',
            code=code,batch='offline',quantity=one("select number from inventory where rfid=?",t),
            unit=one("select unit from inventory where rfid=?",t)) for t in returned]
        assert feed(completed,'return')['count']==3
        assert one("select json_type(rfids) from returnOrder where orderNo='offline'")=='text'
        doc=dict(userID=aid,type='hasOrder',orderNo='offline',items=[dict(rfid=t,cabinetID=cab) for t in returned])
        before=counts()
        # Exact label but mismatched ordered quantity cannot be returned even if in stock.
        mismatched=dict(completed[0],orderNo='wrong-qty',quantity=200)
        feed([mismatched],'return')
        call(supplier,dict(doc,orderNo='wrong-qty',items=doc['items'][:1]),409)
        assert counts()==before and one("select type from returnOrder where orderNo='wrong-qty'")=='pending'
        print('Ordered return refused for a quantity mismatch')
        archive=one('select count(*) from inventory_archive')
        c.execute("""create trigger fault before insert on stock_movement when NEW.rfid='local-100-5'
                     begin select raise(abort,'offline error'); end""")
        call(supplier,doc,409)
        assert one("select type from returnOrder where orderNo='offline'")=='pending'
        assert counts()==before and one('select count(*) from inventory_archive')==archive
        c.execute('drop trigger fault')
        call(supplier,doc)
        assert one("select type from returnOrder where orderNo='offline'")=='completed'
        assert one("select sum(json_extract(snapshot,'$.number')) from inventory_archive where operator_id=?",aid)==18
        before=counts()
        call(supplier,doc,409)
        assert counts()==before
        call('stock/createReturnOrder',dict(userID=aid,type='noOrder',list=[dict(rfid=labels[7])]))
        assert one('select count(*) from inventory_archive')==archive+4
        print('Supplier return fault, retry, stock snapshot, repeated request and no-order return passed')
        c.execute("""INSERT INTO inventory_task(taskId,taskName,status,operatingRoomIDs,plannedCount)
                      VALUES('offline','offline','running','[]',9)""")
        c.execute("""INSERT INTO inventory_task_detail(taskId,rfid,name,snapshotStatus)
                      VALUES('offline','test','test','inStock')""")
        c.execute("update inventory_task set plannedCount=1 where taskId='offline'")
        call('inventoryTask/cancel',dict(taskId='offline'))
        c.execute("insert into inventory_task(taskId,taskName,status,operatingRoomIDs,plannedCount) values('no-snapshot','demo','running','[]',9)")
        call('inventoryTask/cancel',dict(taskId='no-snapshot'))
        assert one("select plannedCount from inventory_task where taskId='no-snapshot'")==9
        assert c.execute("select status,plannedCount,missingCount from inventory_task where taskId='offline'").fetchone()==('canceled',1,1)
        print('Cancellation recomputed counts from the available task detail')
        # Catch-up with more than one default page. Only artificial stock has backdated inbound times.
        call(route,inbound('catchup',106))
        c.execute("""update stock_movement set created_at=datetime('now','localtime','-1 day')
           where rfid like 'local-catchup-%' and operation_type='Inbound'""")
        c.execute("""insert into consumableLog(code,rfid,type,creat_time)
                    select code,rfid,0,datetime('now','localtime','-2 minutes') from inventory where rfid like 'local-catchup-%'""")
        current=cursor()
        call('offline/pending',10)
        assert one("select count(*) from inventory where rfid like 'local-catchup-%' and status='consumed'")==106
        before=counts()
        call('offline/pending',10)
        assert counts()==before and cursor()==current
        print('Catch-up over 106 already stored events applied exactly once')
        # Sender retry of a completed return must not reopen or replace it.
        completed=[dict(r,eventTime='2026-01-01 00:00:00') for r in completed]
        request=urllib.request.Request('http://127.0.0.1:5099/api/offline/returns',
             json.dumps({'items':completed}).encode(),headers={'Authorization':'Bearer '+TOKEN,'Content-Type':'application/json'})
        with urllib.request.urlopen(request,timeout=60) as r:
            assert json.load(r)['held']==0
        assert feed([dict(completed[0],rfid='extra-late')],'return')['held']==1
        assert one("select type from returnOrder where orderNo='offline'")=='completed'
        assert one("select value from sysconfig where name='last_update_pending_return_order_date'")=='2027-01-03 08:00:00'
        print('Completed supplier order stayed closed, return sync cursor did not go back')
        # Replay every event affecting the 61 verified refund corrections, using real rows.
        source=[dict(code=r[0],rfid=r[1],type=r[2],eventTime=r[3]) for r in c.execute("""
          select code,rfid,type,creat_time from consumableLog where rfid in
          (select rfid from inventory where id in (select value from json_each(?))) order by id desc""",
          (Path('/seed/refunds').read_text(),))]
        assert len(source)==187
        before=counts()
        assert sync(source)['applied']==0 and counts()==before
        assert all(state(e['rfid'])=='consumed' for e in source)
        print('Replayed all 187 real events for 61 corrected tags without changing inventory')
    with start('fixed'):
        login()
        before=counts()
        assert sync(rows)['applied']==0 and counts()==before and state(tag)=='consumed'
        print('Yao restart replay passed')
        # An alternate mode and SPD lookup are simulated only in the throwaway copy.
        c.execute("update businessSetting set onShelfInboundMethod='noOrder'")
        body=dict(type='noOrder',bindingId=cab,userID=aid,target_location_id=centers[0],
                  items=[dict(cabinetID=cab,codeList=['test-noorder-1','test-noorder-2'])])
        call('stock/noOrderInbound',body)
        assert one("select sum(number) from inventory where rfid like 'test-noorder-%'")==16
        assert one("select sum(number) from inboundAndReturnDetail where rfid like 'test-noorder-%'")==16
        before=counts()
        call('stock/noOrderInbound',body,409)
        assert counts()==before
        c.execute("update businessSetting set onShelfInboundMethod='hasOrder'")
        print('No-order inbound from local SPD stub and duplicate refusal passed')

    def business_fingerprint():
        tables=['inventory','inventory_archive','consumableLog','stock_movement','pendingInboundOrder','returnOrder',
            'inboundAndReturnOrder','inboundAndReturnDetail','transfer_orders','transfer_order_items',
            'TakeAndReturnLog','TakeAndReturnLogDetail','inventory_task','inventory_task_detail','sysconfig','legacy_spd_inbox']
        if merged: tables+=['pda_operation','pda_checkout_receipt','inventory_scan_batch']
        digest=hashlib.sha256()
        import pickle
        for table in tables:
            cur=c.execute('select rowid,* from '+table+' order by rowid')
            while True:
                rows=cur.fetchmany(2000)
                if not rows: break
                digest.update(pickle.dumps(rows,protocol=5))
        return digest.digest()
    proof=business_fingerprint()
    retained={'legacy_spd_inbox'}
    if merged:
        c.executescript(Path('/test/remove_receipts.sql').read_text())
        retained.update(['pda_operation','pda_checkout_receipt'])
        with start('prior'):
            login()
            assert request_json('transfer/detail?order_no=TRmove-v2-0')['status']==200
        assert proof==business_fingerprint()
        c.executescript(Path('/test/receipts.sql').read_text())
        with start('fixed'):
            login()
            assert request_json('stock/createTakeAndReturnLog/v2',take_v2)==original_v2
        assert proof==business_fingerprint()
        print('Rollback to previous production scripts and reinstall retained the original v2 checkout receipt')
        c.executescript(Path('/test/remove_receipts.sql').read_text())
    c.executescript(Path('/test/remove_legacy.sql').read_text())
    assert {s for s in schema() if s[2] not in retained}==old_schema
    with start('raw'):
        login()
        no=move1['transfer_order_ids'][0]
        req=urllib.request.Request('http://127.0.0.1:5099/api/transfer/detail?order_no='+no,
                    headers={'Authorization':'Bearer '+TOKEN})
        with urllib.request.urlopen(req,timeout=20) as r:
            transfer=json.load(r)
        assert transfer['status']==200 and {it['rfid'] for it in transfer['data']['items']}==set(labels[:2])
    assert proof==business_fingerprint()
    c.executescript(Path('/test/legacy.sql').read_text())
    assert proof==business_fingerprint()
    c.executescript(Path('/test/remove_legacy.sql').read_text())
    assert proof==business_fingerprint()
    print('Reapply and remove SQL twice preserved the full ledger and review inbox')
    print('Raw Yao read new transfer after rollback. Tables verified:',19 if merged else 16)
    assert one('pragma integrity_check')=='ok' and c.execute('pragma foreign_key_check').fetchone() is None
    c.close()
    print('PASS local Yao 0.10.4 with read-only sealed legacy source')

if __name__=='__main__':
    if sys.argv[1]=='--inside':
        sys.path.insert(0,'/testbase')
        from site_initial import original_yao
        run()
    elif sys.argv[1]=='--merged':host(Path(sys.argv[2]),merged=True)
    else: host(Path(sys.argv[1]))
