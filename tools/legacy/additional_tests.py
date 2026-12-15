"""Extra legacy API checks. Receives an authenticated loopback request helper from test_legacy."""
import json
import urllib.parse

def verify_readers(c,request,restored=543708):
    def one(sql,*args):return c.execute(sql,args).fetchone()[0]
    tag=one('select rfid from inventory where id=2575')
    def page(end,p,n):
        x=request('record/getStockMovementList',dict(rfid=tag,startTime='2025-12-10 00:00:00',endTime=end,page=p,pagesize=n))
        assert x['code']==0
        return x['data']
    assert [r['id'] for r in page('2025-12-10 23:59:59',1,10)['items']]==[restored,24692,24665]
    assert [page('2025-12-31 23:59:59',i,1)['items'][0]['id'] for i in (1,2,3)]==[restored,24692,24665]
    print('2575 API verified by business date, full range and one-row pagination')
    pairs=c.execute('select orderNo from transfer_orders group by orderNo having count(*)>1').fetchall()
    assert len(pairs)==3
    for (doc,) in pairs:
        uri='transfer/detail?'+urllib.parse.urlencode({'order_no':doc})
        assert request(uri)['status']==409
        for i, in c.execute('select id from transfer_orders where orderNo=?',(doc,)):
            x=request(uri+'&id='+str(i))
            assert x['status']==200 and x['data']['id']==i
            assert {r['id'] for r in x['data']['items']}=={d[0] for d in c.execute('select id from transfer_order_items where transfer_order_id=?',(i,))}
    print('Ambiguous lookup refused. All 6 historic transfers resolved by ID')
    pending=request('stock/getReturnStockOrder?type=get')['data']
    assert len(pending)==162 and sum(len(o['items']) for o in pending)==324
    assert all(o['requiresReview'] for o in pending)
    assert all(it['requestedQuantity'] is not None for o in pending for it in o['items'])
    for doc,qty in [(94,22),(129,84)]:
        line=next(o for o in pending if o['orderNo']==one('select orderNo from returnOrder where id=?',doc))
        assert any(it['number']==1 and it['requestedQuantity']==qty for it in line['items'])
    print('All 162 nested-JSON return orders / 324 lines returned and held')
    tasks=request('inventoryTask/list',dict(statusList=['canceled'],pagesize=100))['data']['items']
    assert len(tasks)==61 and all(t['status']=='canceled' and t.get('requiresReview') is False for t in tasks)
    incomplete=[t for t in tasks if t['snapshotComplete'] is False]
    assert {t['id'] for t in incomplete}=={3,4,5,8,9,11,26,27,28,29,30,31,33,34,35,36,37,41,42}
    for task in incomplete:
        assert task['missingCount'] is None and task['surplusCount'] is None
        detail=request('inventoryTask/detail?'+urllib.parse.urlencode({'taskId':task['taskId'],'pagesize':1}))
        assert detail['status']==200 and detail['data']['task']['status']=='canceled'
        summary=detail['data']['summary']
        assert summary['requiresReview'] is False and summary['missingCount'] is None and summary['surplusCount'] is None
    print('All 19 canceled incomplete tasks remain void on list and detail. No review or stock discrepancy.')

def verify_sync(c,call):
    def one(sql,*args):return c.execute(sql,args).fetchone()[0]
    def feed(rows,k='pending',expected=200):
        c.execute('update offline_feed set batch=?',(json.dumps(rows),))
        r=call('system/triggerViewFetch',{'types':[k],'from':'2025-12-10 00:00:00'},expected)
        return r['items'][k] if expected==200 else None
    row=dict(orderNo='offline-in',rfid='pending-1',name='demo',code='offline',batch='B',unit='unit',quantity='8.000',
             productionDate='2026-01-01',expiryDate='2030-12-31',eventTime='2027-01-02 00:00:00')
    conflict=[dict(row,orderNo='hold-in',rfid='a'),dict(row,orderNo='hold-in',rfid='a',quantity=9)]
    test=feed([row,row]+conflict)
    assert test['count']==1 and test['held']==2
    assert one("select count(*) from pendingInboundOrder where orderNo='hold-in'")==0
    assert one("select quantity from pendingInboundOrder where orderNo='offline-in'")==8
    feed([row,row]+conflict)
    assert one("select count(*) from legacy_spd_inbox where order_no='hold-in'")==1
    assert feed([dict(row,quantity=4)])['held']==1
    assert one("select quantity from pendingInboundOrder where orderNo='offline-in'")==8
    before=one("select value from sysconfig where name='lastupdatependingorderdate'")
    feed([dict(row,eventTime='bad')],expected=500)
    c.execute("""create trigger fail_sync before insert on pendingInboundOrder when NEW.rfid='offline-fail'
                 begin select raise(abort,'offline fault'); end""")
    more=[dict(row,orderNo='test-large',rfid='pending-new-'+str(i),eventTime='2027-01-03 00:00:00') for i in range(501)]
    more[-1]['rfid']='offline-fail'
    feed(more,expected=500)
    assert one("select value from sysconfig where name='lastupdatependingorderdate'")==before
    assert one("select count(*) from pendingInboundOrder where orderNo='test-large'")==0
    c.execute('drop trigger fail_sync')
    assert feed(more)['count']==501
    assert one("select count(*) from pendingInboundOrder where orderNo='test-large'")==501
    print('SPD inbound: identical retry, conflicts held, 501-line failure retained cursor and rolled back, retry passed')
    rejected=[dict(row,orderNo='offline-review',rfid=t) for t in [None,'pending-good']]
    good=dict(row,orderNo='offline-output',rfid='pending-valid')
    result=feed(rejected+[good],'return')
    assert result['count']==1 and result['held']==2
    assert one("select count(*) from returnOrder where orderNo='offline-review'")==0
    assert one("select count(*) from legacy_spd_inbox where kind='out' and order_no='offline-review'")==1
    feed([dict(good,rfid='pending-add')],'return')
    assert set(json.loads(one("select tags from legacy_return_tags where orderNo='offline-output'")))=={'pending-valid','pending-add'}
    assert feed([dict(good,unit='changed')],'return')['held']==1
    print('SPD returns: retained incomplete order, merged valid tags, held unit change')
    return feed
