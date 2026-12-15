from pathlib import Path

HERE=Path(__file__).resolve().parent

def apply(app,splice,replace):
    root='scripts/hv3/stock/'
    name=root+'stock.js'
    src=app[name]
    src=splice(src,'    //保存到取用归还记录表中','        return _ret;', '    const _ret=commit.result;')
    src=replace(src,'    if (user.dictionaryManagementPermission === "specifyCabinet") {\n      //指定货柜','''    let commit;
    try {
      commit=commitDoor(params,serverTimestamp);
    } catch (err) {
      return Process("scripts.return.RError",{rfids:takeList.concat(returnList).map(x=>x.rfid)},409,
        "请核对取还状态、重复请求和库位");
    }
    if(commit.old) return commit.result;
    if (user.dictionaryManagementPermission === "specifyCabinet") {
      //指定货柜''')
    src=splice(src,'    // 目标位置（供应商/逻辑位置）可选：','  } catch (e) {\n    log.Error(`提交有单退库失败:', '''
    return Process("scripts.hv3.stock.outbound.submitSupplier",Object.assign({},params,{type:"hasOrder"}));''')
    app[name]=src+'\n'+(HERE/'door.js').read_text()
    name=root+'outbound.js'
    app[name]=splice(app[name],'function createReturnOrder(params) {','function wzh() {',
        'function createReturnOrder(params) { return submitSupplier(params); }\n'+(HERE/'supplier.js').read_text())
    name=root+'transfer.ts'
    src=app[name]
    src=splice(src,'function generateTransferOrderNo()', '/** 事务内执行的实际移库逻辑 */','''
export function submitFromPda(payload: SubmitFromPdaPayload) {
  try {
    return TxSubmitFromPda(payload);
  } catch(e) {
    return Process('scripts.return.Error',null,409,'移库未确认，请核对来源和目标地点');
  }
}
''')
    src=splice(src,'    const orderNos: string[] = [];','    const result = {','''
    const docs=Object.keys(groups).map(key=>({
      src:Number(key),
      no:"TR"+new Date().toISOString().replace(/[-:T]/g,"").slice(0,14)+String(Process("utils.str.UUID")).replace(/-/g,""),
      tags:groups[key].map(inv=>inv.rfid)
    }));
    Process("scripts.hv3.log.operation.submitTransfers",{
      docs,dest:toLoc.id,actor:operator_id,device:device_id,reason
    });
    const orderNos=docs.map(g=>g.no);
''')
    src=replace(src,"      wheres: [{ column: 'transfer_order_id', value: order.id }],",
                "      limit: 100000,\n      wheres: [{ column: 'transfer_order_id', value: order.id }],")
    app[name]=src
    app['scripts/hv3/log/operation.js']+='\n'+(HERE/'transfer.js').read_text()
