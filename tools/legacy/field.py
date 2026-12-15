"""Assemble local tests from the verified Yao capture. No remote paths or deployment."""
from pathlib import Path
import sys
import json
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
sys.path.insert(0,str(ROOT/'hcw-server/deploy'))
import site_capture
from yao_compat import baseline, replace

def splice(src, start, end, change):
    a=src.index(start)
    b=src.index(end,a+len(start))
    return src[:a]+change+'\n'+src[b:]

def fix(app):
    path='scripts/hv3/schedules/consume.js'
    src=app[path]
    app[path]=src[src.index('function spdUtilsCall'):src.index('function Get()')] + \
        src[src.index('function getConsumeConfig'):src.index('function normalizeAndDedup')] + (HERE/'consume.js').read_text()
    path='scripts/hv3/log/operation.js'
    src=app[path]
    for key,size in [('inboundOutboundOrderID','items.length'),('operationRecordId','allDetailItems.length')]:
        marker='wheres: [{ column: "'+key+'", value: Number('
        src=replace(src,marker,'limit: '+size+',\n        '+marker)
    src=replace(src,'Number(item.num ? item.num : item.number) || 1,',
                'Number(operationType === "inbound" ? (item.quantity ?? item.number ?? item.num ?? 1) : (item.number ?? item.num ?? 1)),')
    src=replace(src,'return `${prefix}${timePart}`;','return prefix + timePart + Process("utils.str.UUID").replace(/-/g,"");')
    src=replace(src,'          item.cabinetID || Number(cabinetID),',
                '          operationType === "inbound" ? Number(cabinetID) : item.cabinetID || Number(cabinetID),')
    app[path]=src
    path='scripts/hv3/stock/inbound.js'
    src=app[path]
    # The field script calls a function in another module without importing it.
    src=splice(src,'      const dictMap = ensureDictionaryByCodes','    } catch (e) {','''      const rows = Process("scripts.hv3.dictionary.all.inboundRows",uniqueCodes);
      rows.forEach(row=>{dictHitCodes.add(row.subCode);dictRecords[row.subCode]=row;});''')
    app['scripts/hv3/dictionary/all.js']+='\nfunction inboundRows(codes){return Array.from(ensureDictionaryByCodes(codes).values());}\n'
    src=splice(src,'    // 预分配数组和对象','function buildResultResponse','''
    const checked = enrichedItems.map(item=>Object.assign({},item,{orderNo:item.orderNo||params.orderNo||""}));
    if (checked.some(it=>params.orderNo && it.orderNo!==params.orderNo))
      return Process("scripts.return.Error",null,409,"明细和主单的待入库单号不一致");
    const review = new Query("default").Get({sql:{
      stmt:"SELECT DISTINCT j.value AS tag FROM json_each(?) j JOIN consumableLog c ON c.rfid=j.value",
      args:[JSON.stringify(checked.map(x=>x.rfid))]}});
    if (review.length) {
      const rfids=review.map(r=>r.tag);
      return Process("scripts.return.RError",{rfids,committed:0},409,"整批未入库。请移除已消耗或退费的标签，核对后单独提交其余标签");
    }
    submitInbound([{cabinetID:bindingId,items:checked}],userID,type,target_location_id);
    return buildResultResponse(enrichedItems.length,[]);
  } catch(e) {
    log.Error("%v","入库提交失败，请核实标签及待办");
    return Process("scripts.return.Error",null,409,"入库未确认，请核实标签、件数和待办后重试");
  }
}

'''+(HERE/'inbound.js').read_text())
    src=replace(src,'!== "noOrder" && type !== "noOrder"','!== "noOrder" || type !== "noOrder"')
    src=replace(src,"            num: stock.num,","            num: stock.num, number: stock.number,")
    src=splice(src,"  // 如果没有有效数据，直接返回","  // 交互写入：直接写入",'''
  if (!allItemsToInsert.length)
    return Process("scripts.return.Error",null,409,"SPD 未返回完整的无单入库数据，未入库");
''')
    src=splice(src,'  // 交互写入：直接写入','  if (failCount > 0)', '''
  try {
    if (errorItems.length) return Process("scripts.return.Error",null,409,"SPD 返回不完整，整单未入库");
    const wanted = items.reduce((out,it)=>out.concat(it.codeList),[]).map(String).sort();
    const got = allItemsToInsert.map(it=>String(it.rfid)).sort();
    if (JSON.stringify(wanted)!==JSON.stringify(got))
      return Process("scripts.return.Error",null,409,"SPD 标签清单不匹配，整单未入库");
    submitInbound(itemsByCabinet,userID,"noOrder",target_location_id);
    successCount=got.length;
  } catch(e) {
    return Process("scripts.return.Error",null,409,"无单入库未确认，请核对待办和库存");
  }
  try {
    Process("scripts.hv3.stock.stock.checkDictionaryID");
    Process("scripts.hv3.stock.stock.updateExpiryStatus");
  } catch(e) {log.Error("%v","入库已提交，字典或效期刷新失败");}
''')
    src=splice(src,'function TxNoOrderInbound','function getSingleStockByRfid','')
    app[path]=src
    path='scripts/hv3/stock/pending_inbound_order.js'
    src=replace(app[path],'    var formattedData = processAndGroupPendingOrders(',
                '    markPendingReview(filteredOrders);\n    var formattedData = processAndGroupPendingOrders(')
    src=replace(src,'      isShelfed: false','      isShelfed: false,\n      requiresReview: !!item.requiresReview, reviewReason: item.reviewReason || ""')
    app[path]=src+'\n'+(HERE/'review_pending.js').read_text()
    path='scripts/hv3/setting/system.js'
    app[path]=replace(app[path],"        result.items.consume = ret?.data || { count: 0, list: [] };",
        '        if (!ret || ret.status!==200) throw new Error("消耗同步未完成");\n        result.items.consume=ret.data;')
    path='scripts/hv3/spd/utils.js'
    app[path]=splice(app[path],'  if (existingId) {','/**\n * 获取游标配置',"""
  const db=new Query("default");
  db.Run({sql:{stmt:"INSERT INTO sysconfig(name,value) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM sysconfig WHERE name=?)",
    args:[configName,newValue,configName]}});
  db.Run({sql:{stmt:"UPDATE sysconfig SET value=? WHERE name=? AND value<?",args:[newValue,configName,newValue]}});
}
""")
    import stock,fixes
    stock.apply(app,splice,replace)
    fixes.apply(app,splice,replace)

def build(tmp):
    sources=site_capture.verify()
    app=baseline(ROOT/'hcw_yao',sources)
    app['app.yao']=json.dumps(dict(name="HCW",short="HCW",version="0.10.5",xgen="1.0",
                                   description="HCW local",startup="scripts.startup.run"))
    initial=dict(app)
    fix(app)
    for version,files in [('raw',initial),('fixed',app)]:
        for name,data in files.items():
            dest=tmp/version/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes(data.encode() if data!=initial.get(name) else sources.get(name,data.encode()))
    print('Reviewed differences:',[k for k in app if initial.get(k)!=app[k]],flush=True)
