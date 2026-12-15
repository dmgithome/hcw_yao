"""Exercise all four receipt routes inside the disconnected Yao regression container."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

def verify_receipts(c, request, inbound, door, move, centers, aid, flags):
    assert Path('/.dockerenv').exists() and Path.cwd() == Path('/demo')
    def one(q,*args):return c.execute(q,args).fetchone()[0]
    def send(path,b,status):
        response=request(path+'/v2',b)
        assert response.get('status')==status,(path,response.get('status'),status,str(response.get('message'))[:105])
        if 'request_id' in b:assert response.get('request_id')==b['request_id']
        return response
    add='stock/hasOrderInbound'
    checkout='stock/createTakeAndReturnLog'
    transfer='transfer/submit_from_pda'
    scan='inventoryTask/submitScanBatch'
    bad=dict(inbound('used',1),request_id='blocked-v2')
    bad['items'][0]['rfid']=flags[0]['rfid']
    send(add,bad,409)
    fresh=dict(inbound('receipt',3),request_id='new-v2')
    tags=[r['rfid'] for r in fresh['items']]
    original=send(add,fresh,200)
    assert original['data']['accepted']==tags and not original['data']['rejected']
    assert send(add,fresh,200)==original
    send(add,dict(fresh,target_location_id=centers[1]),409)
    assert one("select sum(number) from inventory where rfid like 'local-receipt-%'")==18
    assert one("select count(*) from inboundAndReturnDetail d join inboundAndReturnOrder h on d.inboundOutboundOrderID=h.id where h.orderNo='INnew-v2' and d.cabinetID=h.cabinetID and d.created_at=h.time")==3
    mixed=dict(inbound('mixed-v2',2),request_id='individual-v2')
    mixed['items'][1]['rfid']=tags[0]
    partial=send(add,mixed,207)
    assert partial['data']['accepted']==['local-mixed-v2-0'] and partial['data']['rejected'][0]['rfid']==tags[0]
    assert send(add,mixed,207)==partial
    print('v2 inbound: quantities, references, consumed tag, 207 receipt, request collision and retry passed')
    take=dict(door(31,tags[:2]),request_id='take-v2')
    first=send(checkout,take,200)
    assert first['data']['recordId'] and set(first['data']['detailIdsByRfid'])==set(tags[:2])
    assert send(checkout,take,200)==first
    send(checkout,dict(door(32,tags[:1]),request_id='overlap-v2'),409)
    ret=dict(door(33,[],tags[:2]),request_id='return-v2')
    assert send(checkout,ret,200)['data']['returnCount']==2
    assert send(checkout,take,200)==first
    assert one("select count(*) from inventory where rfid like 'local-receipt-%' and status='inStock' and current_location_id=?",centers[0])==3
    print('v2 door receipts: real IDs, no second take, replay after return passed')
    mv=dict(move(tags,centers[1]),request_id='move-v2')
    c.execute("""create trigger fault before insert on stock_movement when NEW.rfid='local-receipt-1'
                 begin select raise(abort,'offline error'); end""")
    send(transfer,mv,503)
    assert one("select count(*) from pda_operation where request_key='move-v2'")==0
    assert one("select count(*) from inventory where rfid like 'local-receipt-%' and current_location_id=?",centers[0])==3
    c.execute('drop trigger fault')
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(lambda _: request(transfer+'/v2',mv),range(2)))
    receipt=send(transfer,mv,200)
    assert all(r==receipt or r.get('status')==503 for r in results)
    assert one("select count(*) from transfer_orders where orderNo='TRmove-v2-0'")==1
    assert one("select count(*) from stock_movement where log_source_id like 'transfer_pda&TRmove-v2-0&%'")==3
    print('v2 transfer: atomic failure, concurrent replay and one ledger entry per tag passed')
    c.execute("""insert into inventory_task(taskId,taskName,operatingRoomIDs,status,plannedCount)
              values('offline-batch','offline','[]','running',1)""")
    c.execute("""insert into inventory_task_detail(taskId,rfid,name,snapshotStatus,scanStatus,checkStatus)
              values('offline-batch','scan-test','offline','inStock','notScanned',NULL)""")
    body=dict(taskId='offline-batch',userId=aid,rfidList=['scan-test','extra','extra'])
    for _ in range(2):
        receipt=send(scan,body,200)['data']
        assert receipt['acceptedRfids']==['scan-test','extra']
        assert [receipt[k] for k in ('normalCount','scannedCount','surplusCount','missingCount')]==[1,2,1,0]
    assert one("select count(*) from inventory_task_detail where taskId='offline-batch'")==2
    print('v2 scan: repeated labels and batches left counts unchanged')
    return take, first

def overlay(seed, root):
    """Only load reviewed script, API and model files from the local Yao checkout."""
    import hashlib, shutil
    shutil.copytree(seed/'fixed',seed/'prior')
    files = [
        'scripts/hv3/connect_db/db.js',
        'scripts/hv3/dictionary/all.js',
        'scripts/hv3/log/operation.js',
        'scripts/hv3/schedules/consume.js',
        'scripts/hv3/schedules/spdPendingOrder.js',
        'scripts/hv3/setting/system.js',
        'scripts/hv3/spd/utils.js',
        'scripts/hv3/stock/inbound.js',
        'scripts/hv3/stock/inventory_task.js',
        'scripts/hv3/stock/outbound.js',
        'scripts/hv3/stock/pending_inbound_order.js',
        'scripts/hv3/stock/stock.js',
        'scripts/hv3/stock/transfer.ts',
        'scripts/hv3/stock/pda_operation.js',
        'scripts/hv3/stock/inventory_scan.js',
        'apis/hv3/stock.http.yao',
        'apis/hv3/transfer.http.yao',
        'apis/hv3/inventory_task.http.yao',
        'models/hv3/stock/pda_operation.mod.yao',
        'models/hv3/stock/pda_checkout_receipt.mod.yao',
        'models/hv3/log/inbound_and_return_detail.mod.yao',
        'models/hv3/log/inbound_and_return_order.mod.yao',
        'models/hv3/log/take_and_return.mod.yao',
        'models/hv3/log/take_and_return_detail.mod.yao',
        'models/hv3/warning/overtake.mod.yao',
    ]
    for name in files:
        src=root/name
        dest=seed/'fixed'/name
        assert src.is_file() and not src.is_symlink()
        shutil.copyfile(src,dest)
        assert hashlib.sha256(src.read_bytes()).digest()==hashlib.sha256(dest.read_bytes()).digest()
    print('Local release overlay:',len(files),'files verified')
