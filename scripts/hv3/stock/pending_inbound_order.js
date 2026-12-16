// 待上架单的相关操作（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图 spd_view_in_order_forhcw，通过 db.js 直连查询

function spdUtilsCall(fnName) {
  var args = Array.prototype.slice.call(arguments, 1);
  try {
    var utils = Process("scripts.hv3.spd.utils");
    if (utils && typeof utils[fnName] === "function") {
      return utils[fnName].apply(utils, args);
    }
  } catch (e) {
    // ignore
  }
  return Process.apply(null, ["scripts.hv3.spd.utils." + fnName].concat(args));
}

// ============================================================
// 查询接口
// ============================================================

// 根据 rfid 获取待上架耗材信息
function getPendingInboundOrderByRfid(rfid) {
  try {
    if (!rfid) {
      return Process("scripts.return.Error", null, 400, "请传入要查询的耗材唯一码信息");
    }

    var pendingInboundOrder = Process("models.hv3.stock.pending_inbound_order.Get", {
      wheres: [{ column: "rfid", value: rfid }]
    })[0];

    if (!pendingInboundOrder) {
      return Process("scripts.return.Error", null, 404, "未查询到待上架耗材信息");
    }

    return Process("scripts.return.Success", pendingInboundOrder, "查询待上架耗材信息成功");
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// 从视图中获取待上架耗材信息
function getPendingInboundOrderFromView(startDate) {
  try {
    console.warn("从视图中获取待上架耗材信息");
    console.warn("startDate:", startDate);

    var _data = Process("scripts.hv3.connect_db.db.getPendingInboundOrder", startDate);

    if (_data.length === 0) {
      console.warn("暂无需要新的待上架单数据");
      return Process("scripts.return.Success", [], "暂无需要新的待上架单数据");
    }

    return Process("scripts.return.Success", _data, "获取待上架耗材信息成功");
  } catch (e) {
    log.Error("%v", "从视图中获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 更新待上架单（从视图获取）
// ============================================================

function updatePendingInboundOrder(startDate) {
  let lock,success=false;
  try {
    lock=spdUtilsCall("claimJob","pending");
    if(!lock) return Process("scripts.return.Error",null,409,"待上架同步正在运行");
    // 从视图获取
    var resp = getPendingInboundOrderFromView(startDate);

    if(!resp || resp.status!==200 || !Array.isArray(resp.data)) throw new Error("SPD 待入库查询失败");
    if(!spdUtilsCall("ownsJob",lock)) throw new Error("待上架任务已失效");
    log.Info("%v","SPD pending read_ms="+(Date.now()-lock.start));
    const result=Process("scripts.hv3.schedules.spdPendingOrder.TxApplyPendingInbound",{rows:resp.data});
    success=true;
    return Process("scripts.return.Success",result,result.held?"待入库单有明细需核对":"待入库同步完成");
  } catch (e) {
    log.Error("%v", "更新待上架单记录:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  } finally { if(lock) spdUtilsCall("finishJob",lock,success); }
}

// ============================================================
// 获取未上架的待上架单
// ============================================================

function getPendingInboundOrder(type, includeResolved) {
  if (type === undefined) type = "Get";

  try {
    // 获取待上架单前需要更新待上架单
    if (type === "Update") {
      var cursor = spdUtilsCall("getCursorConfig", "lastupdatependingorderdate") || { id: null, value: null };
      var lastTime = cursor.value;

      if (!lastTime) {
        lastTime = spdUtilsCall("getViewBeginTime");
        if (!lastTime) {
          throw new Error("未设置待上架同步时间");
        }
      }

      var updateResult = updatePendingInboundOrder(spdUtilsCall("getQueryBegin",lastTime,5));
      if (updateResult.status !== 200) {
        throw { message: updateResult.message, code: updateResult.status };
      }
    }

    // 查询所有状态为pending的记录
    var pendingOrders = Process("models.hv3.stock.pending_inbound_order.Get", {
      wheres: [{ column: "type", value: "pending" }],
      orders: [{ column: "orderNo", order: "asc" }],
      limit: 200000
    });

    if (!pendingOrders || !Array.isArray(pendingOrders) || pendingOrders.length === 0) {
      return Process("scripts.return.Success", [], "暂无待上架单数据");
    }

    // 获取移除记录，用于过滤
    var exclusions = Process("scripts.hv3.stock.exclusion.getActiveExclusions");

    // 过滤已移除的记录
    var filteredOrders = [];
    for (var i = 0; i < pendingOrders.length; i++) {
      var item = pendingOrders[i];
      if (!isExcluded(item.orderNo, item.code, item.rfid, exclusions)) {
        filteredOrders.push(item);
      }
    }

    if (filteredOrders.length === 0) {
      return Process("scripts.return.Success", [], "暂无待上架单数据（已全部移除）");
    }

    // 构建订单汇总
    var orderNoSet = new Set();
    for (var j = 0; j < filteredOrders.length; j++) {
      var orderNo = filteredOrders[j].orderNo;
      if (orderNo !== null && orderNo !== undefined) {
        orderNoSet.add(orderNo);
      }
    }
    var orderNos = Array.from(orderNoSet);
    var summaryByOrder = buildOrderSummary(orderNos);

    // 数据分组处理
    markPendingReview(filteredOrders);
    var formattedData = processAndGroupPendingOrders(filteredOrders, summaryByOrder);

    if (String(includeResolved)!=="1") formattedData=formattedData.filter(order=>order.children.length);
    return Process("scripts.return.Success", formattedData, "获取未上架的待上架单成功");
  } catch (e) {
    log.Error("%v", "获取未上架的待上架单:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 辅助函数
// ============================================================

function isExcluded(orderNo, code, rfid, exclusions) {
  if (!exclusions) return false;

  // 整单移除
  if (exclusions.excludedOrders && exclusions.excludedOrders[orderNo]) {
    return true;
  }

  // 按子码移除
  if (exclusions.excludedCodes && exclusions.excludedCodes[orderNo] && exclusions.excludedCodes[orderNo][code]) {
    return true;
  }

  // 按唯一码移除
  if (exclusions.excludedRfids && exclusions.excludedRfids[orderNo] && exclusions.excludedRfids[orderNo][rfid]) {
    return true;
  }

  return false;
}

function buildOrderSummary(orderNos) {
  var summaryByOrder = {};

  try {
    if (!orderNos || !Array.isArray(orderNos) || orderNos.length === 0) {
      return summaryByOrder;
    }

    // 去重并过滤空值
    var uniqueOrderNos = [];
    var seen = new Set();
    for (var i = 0; i < orderNos.length; i++) {
      var o = orderNos[i];
      if (o !== null && o !== undefined) {
        var trimmed = String(o).trim();
        if (trimmed.length > 0 && !seen.has(trimmed)) {
          seen.add(trimmed);
          uniqueOrderNos.push(trimmed);
        }
      }
    }

    if (uniqueOrderNos.length === 0) return summaryByOrder;

    var all = [];
    try {
      var IN_BATCH_SIZE = 50000;
      try {
        IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
      } catch (e) { IN_BATCH_SIZE = 900; }
      for (var k = 0; k < uniqueOrderNos.length; k += IN_BATCH_SIZE) {
        var chunk = uniqueOrderNos.slice(k, k + IN_BATCH_SIZE);
        var part = Process("models.hv3.stock.pending_inbound_order.Get", {
          select: ["orderNo", "name", "type", "quantity"],
          wheres: [
            { column: "orderNo", value: chunk, op: "in" },
            { column: "type", value: ["pending", "completed"], op: "in" }
          ],
          limit: 200000
        }) || [];
        for (var pi = 0; pi < part.length; pi++) all.push(part[pi]);
      }
    } catch (e) {
      log.Error("%v", "buildOrderSummary 查询待上架总量失败:" + e.message);
      all = [];
    }

    for (var j = 0; j < all.length; j++) {
      var it = all[j];
      if (!it || !it.orderNo) continue;

      var orderNo = String(it.orderNo);
      var nameKey = it.name || "";
      var qty = Number(it.quantity || 0) || 0;
      var isCompleted = it.type === "completed";

      if (!summaryByOrder[orderNo]) {
        summaryByOrder[orderNo] = { total: 0, pending: 0, completed: 0, perName: {} };
      }

      var s = summaryByOrder[orderNo];
      s.total += qty;
      if (isCompleted) {
        s.completed += qty;
      } else {
        s.pending += qty;
      }

      if (!s.perName[nameKey]) {
        s.perName[nameKey] = { total: 0, pending: 0, completed: 0 };
      }

      var sn = s.perName[nameKey];
      sn.total += qty;
      if (isCompleted) {
        sn.completed += qty;
      } else {
        sn.pending += qty;
      }
    }
  } catch (e) {
    log.Error("%v", "buildOrderSummary 执行异常:" + e.message);
  }

  return summaryByOrder;
}

function processAndGroupPendingOrders(pendingOrders, summaryByOrder) {
  summaryByOrder = summaryByOrder || {};
  var orderMap = new Map();

  var formatDate = function(dateValue) {
    if (!dateValue) return null;
    try {
      if (typeof dateValue === "string" && dateValue.indexOf("T") >= 0) {
        return dateValue.split("T")[0];
      }
      return new Date(dateValue).toISOString().split("T")[0];
    } catch (e) {
      log.Error("%v", "日期格式化失败: " + dateValue + ", 错误: " + e.message);
      return null;
    }
  };

  for (var i = 0; i < pendingOrders.length; i++) {
    var item = pendingOrders[i];
    var orderNo = item.orderNo;
    var nameKey = item.name;

    if (!orderMap.has(orderNo)) {
      var summary = summaryByOrder[orderNo] || {};
      orderMap.set(orderNo, {
        orderNo: orderNo,
        number: summary.total || 0,
        shelfedNumber: summary.completed || 0,
        pendingNumber: 0, consumedWithoutInboundNumber: 0, consumedWithoutInbound: [],
        rpNameTo: item.rpNameTo || null,  // SPD仓库名称（同一订单内相同）
        rpCodeTo: item.rpCodeTo || null,  // SPD仓库编码（同一订单内相同）
        children: new Map()
      });
    }

    var orderGroup = orderMap.get(orderNo);

    // 核销只改变待上架数量。原单、实上架数量和库存流水都保持原样。
    if (item.consumption) {
      orderGroup.consumedWithoutInboundNumber += Number(item.quantity);
      orderGroup.consumedWithoutInbound.push({
        id:item.id, rfid:item.rfid, code:item.code, name:item.name, number:Number(item.quantity),
        statusText:"未入库已消耗", consumeLogId:item.consumption.logId, consumedAt:item.consumption.consumedAt
      });
      continue;
    }
    orderGroup.pendingNumber += Number(item.quantity || 1);
    if (!orderGroup.children.has(nameKey)) {
      var orderSummary = summaryByOrder[orderNo] || {};
      var nameSummary = (orderSummary.perName && orderSummary.perName[nameKey]) || {};
      orderGroup.children.set(nameKey, {
        name: nameKey,
        number: nameSummary.total || 0,
        shelfedNumber: nameSummary.completed || 0,
        children: []
      });
    }

    var nameGroup = orderGroup.children.get(nameKey);

    nameGroup.children.push({
      id: item.id,
      name: item.name,
      code: item.code || "",
      rfid: item.rfid,
      spec: item.spec || "",
      batch: item.batch || "",
      productionDate: formatDate(item.productionDate),
      expiryDate: formatDate(item.expiryDate),
      manufacturer: item.manufacturer || "",
      brand: item.brand || "",
      unit: item.unit || "",
      number: item.quantity || 1,
      isShelfed: false,
      requiresReview: !!item.requiresReview, reviewReason: item.reviewReason || ""
    });
  }

  // 转换 Map -> Array
  var result = [];
  var orderEntries = Array.from(orderMap.entries());
  for (var j = 0; j < orderEntries.length; j++) {
    var order = orderEntries[j][1];
    var childrenEntries = Array.from(order.children.entries());
    var childrenArray = [];
    for (var k = 0; k < childrenEntries.length; k++) {
      childrenArray.push(childrenEntries[k][1]);
    }
    result.push({
      orderNo: order.orderNo,
      number: order.number,
      shelfedNumber: order.shelfedNumber,
      pendingNumber: order.pendingNumber,
      consumedWithoutInboundNumber: order.consumedWithoutInboundNumber,
      consumedWithoutInbound: order.consumedWithoutInbound,
      rpNameTo: order.rpNameTo,  // SPD仓库名称
      rpCodeTo: order.rpCodeTo,  // SPD仓库编码
      reviewCount: childrenArray.reduce((n,g)=>n+g.children.filter(x=>x.requiresReview).length,0),
      children: childrenArray
    });
  }

  return result;
}

// ============================================================
// 其他接口
// ============================================================

function getWarehousingOrderFromSPD(params) {
  try {
    var beginDate = params.beginDate;
    if (!beginDate) {
      return Process("scripts.return.Error", null, 400, "请传入要查询的开始时间");
    }

    var data = Process("scripts.hv3.connect_db.db.getPendingInboundOrder", beginDate);
    console.log("data", data);

    return Process("scripts.return.Success", data, "从spd获取上架单成功");
  } catch (e) {
    log.Error("%v", "从spd获取上架单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

function getReturnOrderFromSpd(params) {
  try {
    var startDate = params.lastTime;
    if (!startDate) {
      return Process("scripts.return.Error", null, 400, "请传入要查询的起始时间");
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      return Process("scripts.return.Error", null, 400, "日期格式不正确，请传入2025-08-02 格式的日期");
    }

    var data = Process("scripts.hv3.connect_db.db.getPendingReturnOrder", startDate);
    return Process("scripts.return.Success", data, "从spd获取退库单成功");

  } catch (e) {
    log.Error("%v", "从spd获取退库单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

function clearPendingInboundOrder() {
  try {
    Process("models.hv3.stock.pending_inbound_order.DestroyWhere", {});
    return Process("scripts.return.Success", "清空待上架表数据成功", "清空待上架表数据成功");
  } catch (e) {
    log.Error("%v", "清空待上架表数据失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// 消耗记录是唯一核销依据。退费、重复或冲突不能据此核销。
function markPendingReview(rows) {
  const db=new Query("default");
  for (let offset=0;offset<rows.length;offset+=250) {
    const batch=rows.slice(offset,offset+250);
    const hits=db.Get({sql:{
      stmt:`SELECT p.id AS pid,l.id AS logId,CAST(l.creat_time AS TEXT) AS consumedAt,
       CASE WHEN p.type='pending' AND p.deleted_at IS NULL AND p.quantity=1
 AND trim(p.rfid)<>'' AND trim(p.code)<>'' AND l.type=0 AND l.code=p.code
 AND datetime(l.creat_time)>=datetime(p.created_at)
 AND NOT EXISTS(SELECT 1 FROM consumableLog c WHERE c.rfid=p.rfid AND c.id<>l.id)
 AND NOT EXISTS(SELECT 1 FROM pendingInboundOrder x WHERE x.rfid=p.rfid AND x.id<>p.id AND x.type='pending' AND x.deleted_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM inventory i WHERE i.rfid=p.rfid)
 AND NOT EXISTS(SELECT 1 FROM inventory_archive a WHERE a.rfid=p.rfid)
 AND NOT EXISTS(SELECT 1 FROM stock_movement m WHERE m.rfid=p.rfid)
 AND NOT EXISTS(SELECT 1 FROM inboundAndReturnDetail d WHERE d.rfid=p.rfid) AND NOT EXISTS(SELECT 1 FROM pendingInboundOrder x JOIN legacy_spd_inbox b ON b.kind='in' AND b.order_no=x.orderNo AND b.reason<>''
 WHERE x.rfid=p.rfid AND x.type='pending' AND x.deleted_at IS NULL) THEN 1 ELSE 0 END AS resolved,
       CASE WHEN l.id IS NOT NULL THEN '已有消耗或退费记录'
         WHEN EXISTS(SELECT 1 FROM pendingInboundOrder x JOIN legacy_spd_inbox b ON b.kind='in' AND b.order_no=x.orderNo AND b.reason<>''
 WHERE x.rfid=p.rfid AND x.type='pending' AND x.deleted_at IS NULL) THEN 'SPD 明细冲突' ELSE '' END AS reason
       FROM json_each(?) j JOIN pendingInboundOrder p ON p.id=j.value
       LEFT JOIN consumableLog l ON l.id=(SELECT min(c.id) FROM consumableLog c WHERE c.rfid=p.rfid) WHERE p.type='pending' AND p.deleted_at IS NULL`,
      args:[JSON.stringify(batch.map(row=>Number(row.id)))]}})||[];
    const byId=new Map(hits.map(row=>[String(row.pid),row]));
    batch.forEach(row=>{
      const hit=byId.get(String(row.id));
      if (hit && Number(hit.resolved)===1) { row.consumption=hit; return; }
      row.reviewReason=hit ? hit.reason : "待办已变化，请刷新";
      row.requiresReview=!!row.reviewReason;
    });
  }
}
