// 待上架单的相关操作（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图 spd_view_in_order_forhcw，通过 db.js 直连查询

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
  try {
    var cursor = Process("scripts.hv3.spd.utils.getCursorConfig", "lastupdatependingorderdate");

    // 从视图获取
    var resp = getPendingInboundOrderFromView(startDate);
    if (resp.status !== 200 || !resp.data || resp.data.length === 0) {
      return Process("scripts.return.Success", [], "暂无需要新的待上架单数据");
    }

    // 规范化 + 去重
    var seen = new Set();
    var rows = [];

    for (var i = 0; i < resp.data.length; i++) {
      var it = resp.data[i];
      it.eventTime = Process("scripts.hv3.spd.utils.normalizeTimeString", it.eventTime || it.createTime);

      if (!it.rfid || !String(it.rfid).trim()) continue;
      if (!it.orderNo || !it.rfid) continue;

      var key = it.orderNo + "|" + it.rfid;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(it);
    }

    if (rows.length === 0) {
      return Process("scripts.return.Success", { inserted: 0 }, "待上架单无有效条目");
    }

    // 事务写入
    var payload = {
      rows: rows,
      sysconfigId: cursor.id,
      sysconfigName: "lastupdatependingorderdate"
    };
    Process("scripts.hv3.tx.tx.RunInTx", "scripts.hv3.schedules.spdPendingOrder.TxApplyPendingInbound", payload);

    return Process("scripts.return.Success", { inserted: rows.length }, "待上架单入库完成");
  } catch (e) {
    log.Error("%v", "更新待上架单记录:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 创建待上架单记录（批量）
// ============================================================

function createPendingInboundOrder(params) {
  try {
    if (!params) {
      return Process("scripts.return.Error", null, 400, "参数不能为空");
    }

    if (!Array.isArray(params)) {
      return Process("scripts.return.Error", null, 400, "参数必须是数组");
    }

    if (params.length === 0) {
      return Process("scripts.return.Success", "0 个耗材添加成功， 0 个耗材添加失败", "创建待上架单记录成功");
    }

    // 去重
    var uniqueMap = new Map();
    for (var i = 0; i < params.length; i++) {
      var item = params[i];
      var key = item.orderNo + "_" + item.rfid;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, item);
      }
    }
    var uniqueParams = Array.from(uniqueMap.values());

    // 批量查询现有记录
    var existingRecords = getExistingRecords(uniqueParams);
    var existingKeys = new Set();
    for (var j = 0; j < existingRecords.length; j++) {
      var rec = existingRecords[j];
      existingKeys.add(rec.orderNo + "_" + rec.rfid);
    }

    var errorItems = [];
    var successCount = 0;
    var failCount = 0;

    for (var k = 0; k < uniqueParams.length; k++) {
      var uItem = uniqueParams[k];
      try {
        var itemKey = uItem.orderNo + "_" + uItem.rfid;

        if (existingKeys.has(itemKey)) {
          failCount++;
          errorItems.push({ orderNo: uItem.orderNo, rfid: uItem.rfid, reason: "耗材信息已存在" });
          continue;
        }

        var processedItem = processItemData(uItem);
        Process("models.hv3.stock.pending_inbound_order.Create", processedItem);
        successCount++;

      } catch (e) {
        failCount++;
        var reason = e.message.indexOf("UNIQUE constraint failed") >= 0 ? "耗材信息已存在" : e.message;
        errorItems.push({ orderNo: uItem.orderNo, rfid: uItem.rfid, reason: reason });
        log.Error("%v", "创建待上架单记录失败 - RFID: " + uItem.rfid + ", 错误: " + e.message);
      }
    }

    // 更新最后记录ID
    if (params.length > 0 && params[params.length - 1].id) {
      try {
        Process("models.hv3.setting.business.Update", 1, {
          pendingInboundOrderLastRecordID: params[params.length - 1].id
        });
      } catch (e) {
        log.Error("%v", "更新最后记录ID失败: " + e.message);
      }
    }

    // 更新游标时间
    var cursor = Process("scripts.hv3.spd.utils.getCursorConfig", "lastupdatependingorderdate");
    var lastUpdateTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    Process("scripts.hv3.spd.utils.advanceCursor", "lastupdatependingorderdate", lastUpdateTime, cursor.id);

    var resultMessage = successCount + " 个耗材添加成功， " + failCount + " 个耗材添加失败";
    var resultData = {
      successCount: successCount,
      failCount: failCount,
      totalCount: uniqueParams.length,
      duplicateCount: params.length - uniqueParams.length,
      errorItems: errorItems.length > 0 ? errorItems : undefined
    };

    return Process("scripts.return.Success", resultData, resultMessage);

  } catch (e) {
    log.Error("%v", "创建待上架单记录异常:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 获取未上架的待上架单
// ============================================================

function getPendingInboundOrder(type) {
  if (type === undefined) type = "Get";

  try {
    // 获取待上架单前需要更新待上架单
    if (type === "Update") {
      var cursor = Process("scripts.hv3.spd.utils.getCursorConfig", "lastupdatependingorderdate");
      var lastTime = cursor.value;

      if (!lastTime) {
        lastTime = Process("scripts.hv3.spd.utils.getViewBeginTime");
        if (!lastTime) {
          lastTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
        }
      }

      var updateResult = updatePendingInboundOrder(lastTime);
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
    var formattedData = processAndGroupPendingOrders(filteredOrders, summaryByOrder);

    return Process("scripts.return.Success", formattedData, "获取未上架的待上架单成功");
  } catch (e) {
    log.Error("%v", "获取未上架的待上架单:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 辅助函数
// ============================================================

function getExistingRecords(uniqueParams) {
  try {
    if (uniqueParams.length === 0) return [];

    var existingRecords = [];

    if (uniqueParams.length <= 50) {
      for (var i = 0; i < uniqueParams.length; i++) {
        var item = uniqueParams[i];
        try {
          var records = Process("models.hv3.stock.pending_inbound_order.Get", {
            wheres: [
              { column: "rfid", value: item.rfid },
              { column: "orderNo", value: item.orderNo }
            ],
            select: ["rfid", "orderNo"],
            limit: 1
          });
          if (records && records.length > 0) {
            existingRecords.push(records[0]);
          }
        } catch (e) {
          log.Error("%v", "查询单个记录失败 - RFID: " + item.rfid + ", 错误: " + e.message);
        }
      }
      return existingRecords;
    } else {
      var batchSize = 50;
      for (var j = 0; j < uniqueParams.length; j += batchSize) {
        var batch = uniqueParams.slice(j, j + batchSize);
        var batchResults = getExistingRecords(batch);
        existingRecords = existingRecords.concat(batchResults);
      }
      return existingRecords;
    }
  } catch (e) {
    log.Error("%v", "批量查询现有记录失败: " + e.message);
    return [];
  }
}

function processItemData(item) {
  if (!item.orderNo || !item.name || !item.rfid) {
    throw new Error("订单号、名称和RFID不能为空");
  }

  var formatDate = function(dateValue) {
    if (!dateValue) return null;
    try {
      return new Date(dateValue).toISOString().split("T")[0];
    } catch (e) {
      throw new Error("日期格式错误: " + dateValue);
    }
  };

  return {
    orderNo: item.orderNo,
    name: item.name,
    rfid: item.rfid,
    spec: item.spec || "",
    batch: item.batch || "",
    code: item.code || "",
    quantity: item.quantity || 1,
    unit: item.unit || "",
    manufacturer: item.manufacturer || "",
    brand: item.brand || "",
    productionDate: formatDate(item.productionDate),
    expiryDate: formatDate(item.expiryDate),
    type: "pending",
    consumePermission: item.consumePermission || null,
    rpNameTo: item.rpNameTo || null,
    rpCodeTo: item.rpCodeTo || null
  };
}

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
        rpNameTo: item.rpNameTo || null,  // SPD仓库名称（同一订单内相同）
        rpCodeTo: item.rpCodeTo || null,  // SPD仓库编码（同一订单内相同）
        children: new Map()
      });
    }

    var orderGroup = orderMap.get(orderNo);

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
      isShelfed: false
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
      rpNameTo: order.rpNameTo,  // SPD仓库名称
      rpCodeTo: order.rpCodeTo,  // SPD仓库编码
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
