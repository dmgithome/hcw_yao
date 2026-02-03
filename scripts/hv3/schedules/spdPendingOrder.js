// 上架单和退库单定时更新（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图，通过 db.js 直连查询


// 防重入标志
var __pendingInboundRunning = false;
var __returnOrderRunning = false;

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
// 定时任务入口：待上架单
// ============================================================

function updatePendingInbound() {
  if (__pendingInboundRunning) {
    console.warn("spdPendingOrder.updatePendingInbound: 上一次任务未结束，跳过本次执行");
    return false;
  }

  __pendingInboundRunning = true;
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", { limit: 1 })[0];
    if (!systemSetting) return;

    const interval = systemSetting.pendingTime;
    if (!interval) return;

    var cursor = spdUtilsCall("getCursorConfig", "lastupdatependingorderdate");
    let lastTime = cursor ? cursor.value : null;
    if (!lastTime) {
      lastTime = spdUtilsCall("getViewBeginTime");
    }
    if (!lastTime) {
      console.log("未初始化视图开始时间，跳过上架更新");
      return false;
    }

    if (!spdUtilsCall("shouldUpdate", lastTime, interval)) {
      console.log("没有到更新时间");
      return false;
    }

    log.Info("更新上架单时间到，开始更新");
    const queryBegin = spdUtilsCall("getQueryBegin", lastTime, 5);
    Process("scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder", queryBegin);
    log.Info("待上架单更新完成");

  } catch (e) {
    console.warn("上架单更新时报错:" + e.message);
    log.Error("上架单更新时报错:" + e.message);
  } finally {
    __pendingInboundRunning = false;
  }
}

// ============================================================
// 定时任务入口：退库单
// ============================================================

function updateReturn() {
  if (__returnOrderRunning) {
    console.warn("spdPendingOrder.updateReturn: 上一次任务未结束，跳过本次执行");
    return false;
  }

  __returnOrderRunning = true;
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", { limit: 1 })[0];
    if (!systemSetting) return;

    const interval = systemSetting.pendingTime;
    if (!interval) return;

    var cursor = spdUtilsCall("getCursorConfig", "last_update_pending_return_order_date");
    let lastTime = cursor ? cursor.value : null;
    if (!lastTime) {
      lastTime = spdUtilsCall("getViewBeginTime");
    }
    if (!lastTime) {
      console.log("未初始化视图开始时间，跳过退库更新");
      return false;
    }

    if (!spdUtilsCall("shouldUpdate", lastTime, interval)) {
      console.log("没有到更新时间");
      return false;
    }

    log.Info("更新退库单时间到，开始更新");
    const queryBegin = spdUtilsCall("getQueryBegin", lastTime, 5);
    updateReturnOrder(queryBegin);
    log.Info("退库单更新完成");

  } catch (e) {
    console.warn("退库单更新时报错:" + e.message);
    log.Error("退库单更新时报错:" + e.message);
  } finally {
    __returnOrderRunning = false;
  }
}

// ============================================================
// 兼容旧入口（同时更新上架和退库）
// ============================================================

function update() {
  updatePendingInbound();
  updateReturn();
}

// ============================================================
// 退库单更新（从视图获取）
// ============================================================

function updateReturnOrder(startDate) {
  try {
    const cursor = spdUtilsCall("getCursorConfig", "last_update_pending_return_order_date");

    // 从视图获取退库单
    const rows = Process("scripts.hv3.connect_db.db.getPendingReturnOrder", startDate);

    if (!rows || rows.length === 0) {
      console.log("没有需要更新的退库单");
      return;
    }

    console.log("获取到的退库单", rows);

    // 扁平化（视图返回的是聚合格式：orderNo + rfids JSON数组）
    const items = flattenReturnRows(rows);
    if (items.length === 0) {
      console.log("退库单无有效条目");
      return;
    }

    // 批量写入（分批执行）
    items.sort(function (a, b) {
      var at = a && a.eventTime ? String(a.eventTime) : "";
      var bt = b && b.eventTime ? String(b.eventTime) : "";
      return at === bt ? 0 : at < bt ? -1 : 1;
    });
    const MAX_TX_ITEMS = 500;
    for (let i = 0; i < items.length; i += MAX_TX_ITEMS) {
      const chunk = items.slice(i, i + MAX_TX_ITEMS);
      const payload = {
        items: chunk,
        sysconfigId: cursor.id,
        sysconfigName: "last_update_pending_return_order_date"
      };
      Process("scripts.hv3.schedules.spdPendingOrder.TxApplyReturn", payload);
    }

    return true;
  } catch (e) {
    console.log("退库单更新执行中报错:" + e.message);
    log.Error("退库单更新执行中报错:" + e.message);
  }
}

// ============================================================
// 事务函数：上架单写入 + 游标推进
// ============================================================

function TxApplyPendingInbound(payload) {
  const rows = payload.rows;
  const sysconfigId = payload.sysconfigId;
  const sysconfigName = payload.sysconfigName;

  if (!Array.isArray(rows) || rows.length === 0) return true;

  // 去重 key: orderNo|rfid
  const seen = new Set();
  const toCreate = [];

  for (var i = 0; i < rows.length; i++) {
    var it = rows[i];
    if (!it || !it.orderNo || !it.rfid) {
      log.Warn && log.Warn("TxApplyPendingInbound skip invalid row (orderNo/rfid missing)");
      continue;
    }

    var ts = spdUtilsCall("normalizeTimeString", it.eventTime || it.createTime);
    if (!ts) {
      log.Warn && log.Warn("TxApplyPendingInbound skip invalid row (eventTime missing)");
      continue;
    }

    var key = it.orderNo + "|" + it.rfid;
    if (seen.has(key)) continue;
    seen.add(key);

    toCreate.push({ row: it, ts: ts });
  }

  if (toCreate.length === 0) return true;

  // 写入
  for (var j = 0; j < toCreate.length; j++) {
    var item = toCreate[j];
    var row = item.row;

    try {
      // 幂等校验：按 (orderNo, rfid) 查询是否已存在
      var existed = Process("models.hv3.stock.pending_inbound_order.Get", {
        wheres: [
          { column: "orderNo", value: row.orderNo },
          { column: "rfid", value: row.rfid }
        ],
        select: ["id", "type"],
        limit: 1
      })[0];

      if (existed) {
        // 已存在则跳过，保持幂等
        continue;
      }

      var data = {
        orderNo: row.orderNo,
        name: row.name,
        rfid: row.rfid,
        spec: row.spec || "",
        batch: row.batch || "",
        code: row.code || "",
        quantity: row.quantity || 1,
        unit: row.unit || "",
        productionDate: row.productionDate || null,
        expiryDate: row.expiryDate || null,
        type: "pending",
        consumePermission: row.consumePermission || null,
        rpNameTo: row.rpNameTo || null,
        rpCodeTo: row.rpCodeTo || null
      };
      Process("models.hv3.stock.pending_inbound_order.Create", data);
    } catch (e) {
      log.Error && log.Error("%v", "TxApplyPendingInbound create failed: " + (e.message || e));
    }
  }

  // 推进游标到最大事件时间
  var allTs = toCreate.map(function(x) { return x.ts; });
  // ts 统一为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
  allTs.sort();
  var maxTs = allTs[allTs.length - 1];

  if (maxTs) {
    spdUtilsCall("advanceCursor", sysconfigName || "lastupdatependingorderdate", maxTs, sysconfigId);
  }

  return true;
}

// ============================================================
// 事务函数：退库单写入 + 游标推进
// ============================================================

function TxApplyReturn(payload) {
  const items = payload.items;
  const sysconfigId = payload.sysconfigId;
  const sysconfigName = payload.sysconfigName;

  if (!Array.isArray(items) || items.length === 0) return true;

  // 聚合到单据头
  const orderMap = new Map();

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it.orderNo || !it.rfid) {
      throw new Error("缺少orderNo或rfid");
    }

    var ts = spdUtilsCall("normalizeTimeString", it.eventTime || it.createTime);
    if (!ts) {
      throw new Error("缺少事件时间");
    }

    if (!orderMap.has(it.orderNo)) {
      orderMap.set(it.orderNo, { rfids: new Set(), tsMax: ts });
    }

    var rec = orderMap.get(it.orderNo);
    rec.rfids.add(it.rfid);
    // ts 统一为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
    if (rec.tsMax < ts) {
      rec.tsMax = ts;
    }
  }

  // 写入每张单据
  var entries = Array.from(orderMap.entries());
  for (var j = 0; j < entries.length; j++) {
    var orderNo = entries[j][0];
    var info = entries[j][1];

    var existing = Process("models.hv3.stock.return_order.Get", {
      wheres: [{ column: "orderNo", value: orderNo }],
      limit: 1
    })[0];

    var rfidsArray = Array.from(info.rfids);

    if (existing) {
      var merged = [];
      try {
        var existingRfids = JSON.parse(existing.rfids || "[]");
        var mergedSet = new Set(existingRfids.concat(rfidsArray));
        merged = Array.from(mergedSet);
      } catch (e) {
        merged = rfidsArray;
      }
      Process("models.hv3.stock.return_order.Update", existing.id, {
        rfids: JSON.stringify(merged),
        type: "pending"
      });
    } else {
      Process("models.hv3.stock.return_order.Create", {
        orderNo: orderNo,
        rfids: JSON.stringify(rfidsArray),
        type: "pending"
      });
    }
  }

  // 推进游标到所有items的最大时间
  var allTs = items.map(function(x) {
    return spdUtilsCall("normalizeTimeString", x.eventTime || x.createTime);
  }).filter(Boolean);
  // ts 统一为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
  allTs.sort();
  var maxTs = allTs[allTs.length - 1];

  if (maxTs) {
    spdUtilsCall("advanceCursor", sysconfigName || "last_update_pending_return_order_date", maxTs, sysconfigId);
  }

  return true;
}

// ============================================================
// 工具函数
// ============================================================

// 扁平化退库单行（视图返回 rfids 是 JSON 数组聚合）
function flattenReturnRows(rows) {
  var items = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var arr = [];

    try {
      if (Array.isArray(r.rfids)) {
        arr = r.rfids;
      } else if (r.rfids != null) {
        arr = JSON.parse(String(r.rfids));
      }
      if (!Array.isArray(arr)) arr = [];
    } catch (e) {
      console.warn("flattenReturnRows: rfids parse failed for orderNo=", r.orderNo, "err=", e.message);
      arr = [];
    }

    var ts = spdUtilsCall("normalizeTimeString", r.eventTime || r.createTime);

    for (var j = 0; j < arr.length; j++) {
      var rf = arr[j];
      if (rf) {
        items.push({ orderNo: r.orderNo, rfid: rf, eventTime: ts });
      }
    }
  }

  return items;
}
