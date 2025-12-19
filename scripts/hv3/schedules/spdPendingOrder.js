// 上架单和退库单定时更新（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图，通过 db.js 直连查询



// ============================================================
// 定时任务入口
// ============================================================

function update() {
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", { limit: 1 })[0];
    if (!systemSetting) return;

    const interval = systemSetting.pendingTime;
    if (!interval) return;

    // 获取游标
    let lastTime = Process("scripts.hv3.spd.utils.getCursorConfig", "lastupdatependingorderdate").value;
    if (!lastTime) {
      lastTime = Process("scripts.hv3.spd.utils.getViewBeginTime");
    }
    if (!lastTime) {
      console.log("未初始化视图开始时间，跳过上架/退库更新");
      return false;
    }

    // 判断是否到更新时间
    if (!Process("scripts.hv3.spd.utils.shouldUpdate", lastTime, interval)) {
      console.log("没有到更新时间");
      return false;
    }

    log.Info("更新上架单和退库单时间到，开始更新");

    // 带回看窗口的查询起点
    const queryBegin = Process("scripts.hv3.spd.utils.getQueryBegin", lastTime, 5);

    // 更新上架单
    Process("scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder", queryBegin);
    log.Info("待上架单更新完成");

    // 更新退库单
    log.Info("开始更新退库单");
    updateReturnOrder(queryBegin);
    log.Info("退库单更新完成");

  } catch (e) {
    console.warn("上架单和退库单更新时报错:" + e.message);
    log.Error("上架单和退库单更新时报错:" + e.message);
  }
}

// ============================================================
// 退库单更新（从视图获取）
// ============================================================

function updateReturnOrder(startDate) {
  try {
    const cursor = Process("scripts.hv3.spd.utils.getCursorConfig", "last_update_pending_return_order_date");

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

    // 事务写入
    const payload = {
      items: items,
      sysconfigId: cursor.id,
      sysconfigName: "last_update_pending_return_order_date"
    };
    Process("scripts.hv3.tx.tx.RunInTx", "scripts.hv3.schedules.spdPendingOrder.TxApplyReturn", payload);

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

    var ts = Process("scripts.hv3.spd.utils.normalizeTimeString", it.eventTime || it.createTime);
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
    Process("scripts.hv3.spd.utils.advanceCursor", sysconfigName || "lastupdatependingorderdate", maxTs, sysconfigId);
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

    var ts = Process("scripts.hv3.spd.utils.normalizeTimeString", it.eventTime || it.createTime);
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
    return Process("scripts.hv3.spd.utils.normalizeTimeString", x.eventTime || x.createTime);
  }).filter(Boolean);
  // ts 统一为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
  allTs.sort();
  var maxTs = allTs[allTs.length - 1];

  if (maxTs) {
    Process("scripts.hv3.spd.utils.advanceCursor", sysconfigName || "last_update_pending_return_order_date", maxTs, sysconfigId);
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

    var ts = Process("scripts.hv3.spd.utils.normalizeTimeString", r.eventTime || r.createTime);

    for (var j = 0; j < arr.length; j++) {
      var rf = arr[j];
      if (rf) {
        items.push({ orderNo: r.orderNo, rfid: rf, eventTime: ts });
      }
    }
  }

  return items;
}
