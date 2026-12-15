"""Changes against the captured release only, including the manual and scheduled sync paths."""
from pathlib import Path
HERE=Path(__file__).resolve().parent

def apply(app,splice,replace):
    base='scripts/hv3/'
    name=base+'connect_db/db.js'
    s=app[name]
    s=splice(s,'    return data;\n  } catch (e) {\n    console.log("e:", e.message);\n  }\n}', '\n', '    return data;\n  } catch (e) { throw new Error("SPD 消耗查询失败"); }\n}')
    app[name]=s+"""
// Keep quantities and order membership. The original grouped API remains available to clients.
function getPendingReturnLines(startDate) {
  return new Query("spd_view").Get({sql:{
    stmt:"SELECT ORDER_CODE AS orderNo,RFID AS rfid,CODE AS code,BATCH AS batch,NUM AS quantity,UNIT AS unit,"+
      "CREATE_DATE AS eventTime FROM spd_view_return_stock_order_forhcw WHERE CREATE_DATE > ? ORDER BY ORDER_CODE,CREATE_DATE,RFID",
    args:[startDate]}});
}
"""
    name=base+'schedules/spdPendingOrder.js'
    s=app[name].split('function updateReturnOrder(startDate)')[0]
    s=replace(s,'    Process("scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder", queryBegin);',
              '''    const result=Process("scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder",queryBegin);
    if(!result || result.status!==200) throw new Error("待上架同步失败");''')
    app[name]=s+(HERE/'sync.js').read_text()
    name=base+'setting/system.js'
    s=app[name].split('function flattenReturnRows(rows)')[0]
    s=splice(s,'        let rows = Process("scripts.hv3.connect_db.db.getPendingInboundOrder"', '      }\n    }\n\n    // 待退库', '''
        const rows=Process("scripts.hv3.connect_db.db.getPendingInboundOrder",queryBegin);
        result.items.pending=Process("scripts.hv3.schedules.spdPendingOrder.TxApplyPendingInbound",{rows});''')
    s=splice(s,'        let res = Process("scripts.hv3.connect_db.db.getPendingReturnOrder"', '      }\n    }\n\n    // 待消耗', '''
        result.items.return=Process("scripts.hv3.schedules.spdPendingOrder.updateReturnOrder",queryBegin);''')
    app[name]=replace(s,'    return Process("scripts.return.Success", result, "触发完成");','''    const held=Number(result.items.pending?.held||0)+Number(result.items.return?.held||0);
    return Process("scripts.return.Success",result,held?"已保存异常单据，需核对 "+held+" 行":"触发完成");''')
    name=base+'stock/pending_inbound_order.js'
    s=splice(app[name],'    if (resp.status !== 200','    log.Error("%v", "更新待上架单记录:', '''
    if(!resp || resp.status!==200 || !Array.isArray(resp.data)) throw new Error("SPD 待入库查询失败");
    const result=Process("scripts.hv3.schedules.spdPendingOrder.TxApplyPendingInbound",{rows:resp.data});
    return Process("scripts.return.Success",result,result.held?"待入库单有明细需核对":"待入库同步完成");
  } catch (e) {''')
    s=replace(s,'          lastTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");','          throw new Error("未设置待上架同步时间");')
    s=replace(s,'var updateResult = updatePendingInboundOrder(lastTime);','var updateResult = updatePendingInboundOrder(spdUtilsCall("getQueryBegin",lastTime,5));')
    s=replace(s,'      children: childrenArray','''      reviewCount: childrenArray.reduce((n,g)=>n+g.children.filter(x=>x.requiresReview).length,0),
      children: childrenArray''')
    app[name]=s
    name=base+'stock/stock.js'
    app[name]=splice(app[name],'function getReturnStockOrder(type = "get")','// 测试获取有单退库数据',(HERE/'return_list.js').read_text())
    name=base+'stock/transfer.ts'
    s=splice(app[name],'    const orderNo = query?.order_no','    if (!orders || orders.length === 0)', '''
    const orderNo=query?.order_no || query?.orderNo;
    const id=Number(query?.id || query?.order_id);
    if (!orderNo && !Number.isSafeInteger(id)) return Process('scripts.return.Error',null,400,'缺少移库单号或内部编号');
    const wheres:any[]=[];
    if(orderNo) wheres.push({column:'orderNo',value:String(orderNo)});
    if(query?.id || query?.order_id) {
      if(!Number.isSafeInteger(id)||id<1) return Process('scripts.return.Error',null,400,'移库内部编号无效');
      wheres.push({column:'id',value:id});
    }
    const orders=Process('models.hv3.stock.transfer_order.Get',{wheres,limit:2}) as any[];
    if(orders && orders.length>1) return Process('scripts.return.RError',{requiresReview:true},409,'同号移库单有多张，请指定内部编号');''')
    s=replace(s,"    if (rfids.length === 0) {","    if (rfids.length !== rfid_list.length || rfids.length === 0) {")
    app[name]=s
    name=base+'stock/inventory_task.js'
    s=replace(app[name],'    const items = res.data || res.items || [];','    const items = res.data || res.items || [];\n    markCanceled(items);')
    s=replace(s,'    const summary = {\n      plannedCount,','    markCanceled([task]);\n    const summary = {\n      plannedCount,')
    s=replace(s,'        task,\n        summary,','''        task,
        summary: task.status==="canceled" && !task.snapshotComplete
          ? Object.assign({},summary,{missingCount:null,surplusCount:null,requiresReview:false}) : summary,''')
    app[name]=s+'\n'+(HERE/'review_tasks.js').read_text()
