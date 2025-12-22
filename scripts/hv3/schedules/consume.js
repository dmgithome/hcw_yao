// 消耗单日志获取与处理（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图 spd_view_expend_forhcw，通过 db.js 直连查询

// ============================================================
// 定时任务入口
// ============================================================

// 防重入：避免定时任务重叠导致 SQLite 写锁竞争
var __consumeGetRunning = false;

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

function Get() {
  if (__consumeGetRunning) {
    console.warn("consume.Get: 上一次任务未结束，跳过本次执行");
    return "skip: previous run still running";
  }

  __consumeGetRunning = true;
  try {
    // 1. 检查配置
    const config = getConsumeConfig();
    if (!config.shouldRun) {
      console.log(config.reason);
      return config.reason;
    }

    log.Info("系统设定按间隔获取消耗单时间到，开始获取消耗单，上次更新时间" + config.lastTime);

    // 2. 从视图获取数据
    const rawData = Process("scripts.hv3.connect_db.db.getConsumableLog", config.queryBegin);
    if (!rawData || rawData.length === 0) {
      console.log("没有获取到消耗日志数据");
      return "没有新的消耗日志需要处理";
    }

    console.log("开始处理 " + rawData.length + " 条消耗日志");

    // 3. 规范化 + 去重
    const validData = normalizeAndDedup(rawData);
    if (validData.length === 0) {
      console.log("无有效消耗记录");
      return "无有效消耗记录";
    }

    if (validData.length !== rawData.length) {
      console.warn("存在无效或重复记录: 原始" + rawData.length + "条，有效" + validData.length + "条");
    }

    // 4. 过滤已存在记录
    const newRecords = filterNewRecords(validData);
    console.log("消耗日志去重结果: 原始" + validData.length + "条，去重后" + newRecords.length + "条");

    if (newRecords.length === 0) {
      console.log("无新增消耗记录");
      return "无新增消耗记录";
    }

    // 5-7. 写库阶段：加全局互斥，避免与其他定时任务并发写 SQLite
    var lockKey = "sqlite_write";
    var acquired = false;
    try {
      var r = Process("scripts.hv3.utils.lock.tryAcquire", lockKey, 600000);
      acquired = (r === false) ? false : true;
    } catch (e) {
      acquired = true; // 若锁脚本不可用，则不阻塞主流程
    }
    if (!acquired) {
      console.warn("consume.Get: SQLite 写锁忙，跳过本次执行");
      return "skip: sqlite write busy";
    }

    try {
      // 5. 事务写入
      persistRecords(newRecords, config);
      console.log("批量插入消耗日志完成：总共插入 " + newRecords.length + " 条记录");

      // 6. 应用库存变更
      try {
        var applied = applyToInventory(newRecords);
        console.log("本次新增消耗日志已应用：" + applied + " 条");
      } catch (e) {
        log.Error("%v", "应用新增消耗日志失败:" + e.message);
      }

      // 7. 补偿处理（已存在日志但未产生 movement 的情况）
      try {
        var compensated = applyByCandidates(rawData);
        console.log("补偿应用已存在日志完成：" + compensated + " 条");
      } catch (e) {
        log.Error("%v", "补偿应用已存在日志失败:" + e.message);
      }
    } finally {
      try { Process("scripts.hv3.utils.lock.release", lockKey); } catch (e) {}
    }

    var latestTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    console.log("最后更新消耗单日志完成，最后更新时间" + latestTime);
    log.Info("%v", "最后更新消耗单日志完成，最后更新时间" + latestTime);

    return "消耗日志处理完成: " + newRecords.length + " 条";

  } catch (e) {
    log.Error("获取消耗单日志报错:" + e.message);
    console.log("e:", e.message);
  } finally {
    __consumeGetRunning = false;
  }
}

// ============================================================
// 配置获取
// ============================================================

function getConsumeConfig() {
  var systemSetting = Process("models.hv3.setting.system.Get", {
    select: ["consumeRecord"],
    limit: 1
  })[0];

  if (!systemSetting) {
    return { shouldRun: false, reason: "系统设置未找到" };
  }

  var consumeInterval = systemSetting.consumeRecord;
  if (!consumeInterval) {
    return { shouldRun: false, reason: "消耗记录间隔未设置" };
  }

  var cursor = spdUtilsCall("getCursorConfig", "lastupdateconsumedate");
  var lastTime = cursor.value;

  if (!lastTime) {
    lastTime = spdUtilsCall("getViewBeginTime");
    if (!lastTime) {
      return { shouldRun: false, reason: "未设置视图统一开始时间，跳过消耗拉取" };
    }
  } else {
    if (!spdUtilsCall("shouldUpdate", lastTime, consumeInterval)) {
      return { shouldRun: false, reason: "没有到更新时间" };
    }
  }

  return {
    shouldRun: true,
    lastTime: lastTime,
    queryBegin: spdUtilsCall("getQueryBegin", lastTime, 5),
    cursorId: cursor.id,
    cursorName: "lastupdateconsumedate"
  };
}

// ============================================================
// 数据规范化与去重
// ============================================================

function normalizeAndDedup(rawData) {
  var seen = new Set();
  var result = [];

  for (var i = 0; i < rawData.length; i++) {
    var item = rawData[i];

    // 过滤无效数据
    if (!item || !item.rfid || !String(item.rfid).trim()) continue;
    if (!item.eventTime) continue;

    var ts = spdUtilsCall("normalizeTimeString", item.eventTime);
    if (!ts) continue;

    var type = item.type !== undefined ? item.type : 0;
    var key = item.rfid + "|" + ts + "|" + type;

    if (seen.has(key)) continue;
    seen.add(key);

    result.push({
      code: item.code || "",
      rfid: item.rfid,
      type: type,
      creat_time: ts
    });
  }

  return result;
}

// ============================================================
// 过滤已存在记录
// ============================================================

function filterNewRecords(validData) {
  var rfids = [];
  var rfidSet = new Set();
  for (var i = 0; i < validData.length; i++) {
    if (!rfidSet.has(validData[i].rfid)) {
      rfidSet.add(validData[i].rfid);
      rfids.push(validData[i].rfid);
    }
  }

  if (rfids.length === 0) return [];

  var IN_BATCH_SIZE = 50000;
  try {
    IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
  } catch (e) { IN_BATCH_SIZE = 900; }
  var existing = [];
  for (var x = 0; x < rfids.length; x += IN_BATCH_SIZE) {
    var chunk = rfids.slice(x, x + IN_BATCH_SIZE);
    var part = Process("models.hv3.log.consumable_log.Get", {
      wheres: [{ column: "rfid", value: chunk, op: "in" }]
    }) || [];
    for (var xi = 0; xi < part.length; xi++) existing.push(part[xi]);
  }

  var existingKeys = new Set();
  for (var j = 0; j < existing.length; j++) {
    var r = existing[j];
    var key = r.rfid + "_" + spdUtilsCall("normalizeTimeString", r.creat_time) + "_" + (r.type !== undefined ? r.type : 0);
    existingKeys.add(key);
  }

  var newRecords = [];
  for (var k = 0; k < validData.length; k++) {
    var item = validData[k];
    var itemKey = item.rfid + "_" + item.creat_time + "_" + (item.type !== undefined ? item.type : 0);
    if (!existingKeys.has(itemKey)) {
      newRecords.push(item);
    }
  }

  return newRecords;
}

// ============================================================
// 持久化记录（事务）
// ============================================================

function persistRecords(newRecords, config) {
  // 计算最大事件时间
  var allTs = newRecords.map(function(r) { return r.creat_time; }).filter(Boolean);
  // creat_time 已规范为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
  allTs.sort();
  var maxEventTime = allTs[allTs.length - 1];

  var payload = {
    insertColumns: ["code", "rfid", "creat_time", "type"],
    insertValues: newRecords.map(function(r) {
      return [r.code || "", r.rfid || "", r.creat_time || "", r.type !== undefined ? r.type : 0];
    }),
    fallbackRows: newRecords,
    sysconfigId: config.cursorId,
    sysconfigName: config.cursorName,
    sysconfigValue: maxEventTime
  };

  Process("scripts.hv3.tx.tx.RunInTx", "scripts.hv3.schedules.consume.TxApply", payload);
}

// ============================================================
// 事务函数：批量插入 + 游标推进
// ============================================================

function TxApply(payload) {
  var insertColumns = payload.insertColumns;
  var insertValues = payload.insertValues;
  var fallbackRows = payload.fallbackRows;
  var sysconfigId = payload.sysconfigId;
  var sysconfigName = payload.sysconfigName;
  var sysconfigValue = payload.sysconfigValue;

  if (!Array.isArray(insertColumns) || !Array.isArray(insertValues)) {
    throw new Error("TxApply 参数错误: insertColumns/insertValues 不能为空");
  }

  if (!sysconfigValue) {
    console.log("TxApply: 无 sysconfigValue，将仅执行入库");
  }

  var BATCH_SIZE = 1800;
  try {
    BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', insertColumns.length, BATCH_SIZE);
  } catch (e) { }

  try {
    // 批量插入（分批）
    for (var i = 0; i < insertValues.length; i += BATCH_SIZE) {
      var chunk = insertValues.slice(i, i + BATCH_SIZE);
      Process("models.hv3.log.consumable_log.insert", insertColumns, chunk);
    }
  } catch (e) {
    // 批量失败则降级为单条插入
    console.warn("TxApply: 批量插入失败，降级为单条插入", e.message);
    if (!Array.isArray(fallbackRows)) throw e;

    for (var j = 0; j < fallbackRows.length; j++) {
      Process("models.hv3.log.consumable_log.create", fallbackRows[j]);
    }
  }

  // 推进游标
  if (sysconfigValue) {
    spdUtilsCall("advanceCursor", sysconfigName || "lastupdateconsumedate", sysconfigValue, sysconfigId);
  }

  return true;
}

// ============================================================
// 应用库存变更
// ============================================================

function applyToInventory(newRecords) {
  // 回查ID映射
  var rfids = [];
  var rfidSet = new Set();
  for (var i = 0; i < newRecords.length; i++) {
    if (!rfidSet.has(newRecords[i].rfid)) {
      rfidSet.add(newRecords[i].rfid);
      rfids.push(newRecords[i].rfid);
    }
  }

  var allRows = [];
  if (rfids.length > 0) {
    var IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    for (var x = 0; x < rfids.length; x += IN_BATCH_SIZE) {
      var chunk = rfids.slice(x, x + IN_BATCH_SIZE);
      var part = Process("models.hv3.log.consumable_log.Get", {
        wheres: [{ column: "rfid", value: chunk, op: "in" }]
      }) || [];
      for (var xi = 0; xi < part.length; xi++) allRows.push(part[xi]);
    }
  }

  var idMap = new Map();
  for (var j = 0; j < allRows.length; j++) {
    var row = allRows[j];
    var k = row.rfid + "|" + spdUtilsCall("normalizeTimeString", row.creat_time) + "|" + row.type;
    idMap.set(k, row.id);
  }

  var applied = 0;
  for (var m = 0; m < newRecords.length; m++) {
    var rec = newRecords[m];
    var key = rec.rfid + "|" + rec.creat_time + "|" + rec.type;
    var cid = idMap.get(key);
    var sourceKey = cid ? ("consumable_log&" + cid) : ("consumable_log&tmp:" + rec.rfid + "|" + rec.creat_time + "|" + rec.type);
    applied += applySingleConsumableRow({
      id: cid,
      sourceKey: sourceKey,
      rfid: rec.rfid,
      type: rec.type,
      ts: rec.creat_time
    });
  }

  return applied;
}

// ============================================================
// 单条消耗日志应用库存
// ============================================================

function applySingleConsumableRow(row) {
  try {
    var id = row.id;
    var sourceKey = row.sourceKey;
    var rfid = row.rfid;
    var type = row.type;
    var ts = row.ts;

    if (!rfid || type === undefined || type === null || !ts) return 0;

    if (!sourceKey) {
      sourceKey = id ? ("consumable_log&" + id) : ("consumable_log&tmp:" + rfid + "|" + ts + "|" + type);
    }

    var inv = Process("models.hv3.stock.inventory.Get", {
      wheres: [{ column: "rfid", value: rfid }],
      limit: 1
    })[0];

    if (!inv) return 0;

    var loc = inv.current_location_id || inv.operatingRoomID || inv.cabinetID || null;
    var opTs = spdUtilsCall("normalizeTimeString", ts);

    if (type === 0) {
      // 消耗：inStock|taken|usedReturn -> consumed
      if (inv.status && !(inv.status === "inStock" || inv.status === "taken" || inv.status === "usedReturn")) {
        return 0;
      }

      var prevStatus = inv.status || "inStock";
      Process("models.hv3.stock.inventory.Update", inv.id, { status: "consumed" });

      // 幂等：若已存在同源账本则跳过
      var existed = Process("models.hv3.stock.stock_movement.Get", {
        wheres: [{ column: "log_source_id", value: sourceKey }],
        limit: 1
      })[0];

      if (existed) return 0;

      Process("models.hv3.stock.stock_movement.Create", {
        rfid: rfid,
        operation_type: "Consume",
        status_from: prevStatus,
        status_to: "consumed",
        location_from_id: loc ? String(loc) : null,
        location_to_id: loc ? String(loc) : null,
        device_id: null,
        operator_id: null,
        log_source_id: sourceKey,
        created_at: opTs
      });

      return 1;

    } else if (type === 1) {
      // 消耗退回：consumed -> usedReturn
      if (inv.status && inv.status !== "consumed") return 0;

      Process("models.hv3.stock.inventory.Update", inv.id, { status: "usedReturn" });

      var existed2 = Process("models.hv3.stock.stock_movement.Get", {
        wheres: [{ column: "log_source_id", value: sourceKey }],
        limit: 1
      })[0];

      if (existed2) return 0;

      Process("models.hv3.stock.stock_movement.Create", {
        rfid: rfid,
        operation_type: "ReturnUsed",
        status_from: "consumed",
        status_to: "usedReturn",
        location_from_id: loc ? String(loc) : null,
        location_to_id: loc ? String(loc) : null,
        device_id: null,
        operator_id: null,
        log_source_id: sourceKey,
        created_at: opTs
      });

      return 1;
    }

    return 0;
  } catch (e) {
    log.Error("%v", "应用单条消耗日志失败:" + e.message);
    return 0;
  }
}

// ============================================================
// 补偿应用（已存在日志但未产生 movement）
// ============================================================

function applyByCandidates(list) {
  try {
    var candidates = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var rfid = it.rfid || it.RFID;
      var ts = spdUtilsCall("normalizeTimeString", it.eventTime || it.createTime || it.creat_time);
      var type = it.type !== undefined ? it.type : 0;

      if (rfid && ts) {
        candidates.push({ rfid: rfid, ts: ts, type: type });
      }
    }

    if (candidates.length === 0) return 0;

    var rfids = [];
    var rfidSet = new Set();
    for (var j = 0; j < candidates.length; j++) {
      if (!rfidSet.has(candidates[j].rfid)) {
        rfidSet.add(candidates[j].rfid);
        rfids.push(candidates[j].rfid);
      }
    }

    var rows = [];
    if (rfids.length > 0) {
      var IN_BATCH_SIZE = 50000;
      try {
        IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
      } catch (e) { IN_BATCH_SIZE = 900; }
      for (var x = 0; x < rfids.length; x += IN_BATCH_SIZE) {
        var chunk = rfids.slice(x, x + IN_BATCH_SIZE);
        var part = Process("models.hv3.log.consumable_log.Get", {
          wheres: [{ column: "rfid", value: chunk, op: "in" }]
        }) || [];
        for (var xi = 0; xi < part.length; xi++) rows.push(part[xi]);
      }
    }

    var idMap = new Map();
    for (var k = 0; k < rows.length; k++) {
      var row = rows[k];
      var key = row.rfid + "|" + spdUtilsCall("normalizeTimeString", row.creat_time) + "|" + row.type;
      idMap.set(key, row.id);
    }

    var applied = 0;
    for (var m = 0; m < candidates.length; m++) {
      var c = candidates[m];
      var cKey = c.rfid + "|" + c.ts + "|" + c.type;
      var id = idMap.get(cKey);
      if (!id) continue;

      var existed = Process("models.hv3.stock.stock_movement.Get", {
        wheres: [{ column: "log_source_id", value: "consumable_log&" + id }],
        limit: 1
      })[0];

      if (existed) continue;

      applied += applySingleConsumableRow({ id: id, rfid: c.rfid, type: c.type, ts: c.ts });
    }

    return applied;
  } catch (e) {
    log.Error("%v", "补偿应用候选失败:" + e.message);
    return 0;
  }
}

// ============================================================
// 手动触发一次消耗拉取
// ============================================================

function TriggerOnce(startDate) {
  try {
    var lastTime = startDate;
    if (!lastTime) {
      lastTime = spdUtilsCall("getViewBeginTime");
      if (!lastTime) {
        return Process("scripts.return.Error", null, 400, "未设置视图统一开始时间");
      }
    }

    var queryBegin = spdUtilsCall("getQueryBegin", lastTime, 5);

    // 从视图获取
    var rawData = Process("scripts.hv3.connect_db.db.getConsumableLog", queryBegin);
    if (!rawData || rawData.length === 0) {
      return Process("scripts.return.Success", { count: 0, list: [] }, "无新增消耗记录");
    }

    // 规范化 + 去重
    var validData = normalizeAndDedup(rawData);

    // 过滤已存在
    var newRecords = filterNewRecords(validData);

    // 事务写入
    var allTs = newRecords.map(function(r) { return r.creat_time; }).filter(Boolean);
    // creat_time 已规范为 "YYYY-MM-DD HH:mm:ss"，字符串字典序即时间序
    allTs.sort();
    var maxEventTime = allTs[allTs.length - 1];

    var cursor = spdUtilsCall("getCursorConfig", "lastupdateconsumedate");

    Process("scripts.hv3.tx.tx.RunInTx", "scripts.hv3.schedules.consume.TxApply", {
      insertColumns: ["code", "rfid", "creat_time", "type"],
      insertValues: newRecords.map(function(r) {
        return [r.code || "", r.rfid || "", r.creat_time || "", r.type !== undefined ? r.type : 0];
      }),
      fallbackRows: newRecords,
      sysconfigId: cursor.id,
      sysconfigName: "lastupdateconsumedate",
      sysconfigValue: maxEventTime
    });

    // 应用库存
    var applied = 0;
    try {
      applied = applyToInventory(newRecords);
      applied += applyByCandidates(rawData);
    } catch (e) {
      log.Error("%v", "TriggerOnce 应用新增消耗日志失败:" + e.message);
    }

    return Process("scripts.return.Success", {
      count: newRecords.length,
      list: newRecords.slice(0, 200),
      applied: applied
    }, "消耗记录已拉取并应用");

  } catch (e) {
    log.Error("%v", "TriggerOnce 获取消耗单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// ============================================================
// 扫描时间窗口内的 consumable_log，补偿应用
// ============================================================

function ApplyPending(minutes) {
  try {
    var win = Number(minutes) > 0 ? Number(minutes) : 10;
    var now = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    var end = spdUtilsCall("normalizeTimeString", now);
    var begin = spdUtilsCall("subtractMinutes", end, win);

    var rows = Process("models.hv3.log.consumable_log.Get", {
      wheres: [
        { column: "creat_time", value: begin, op: ">=" },
        { column: "creat_time", value: end, op: "<=" }
      ]
    }) || [];

    var applied = 0;
    var skipped = 0;

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var src = "consumable_log&" + r.id;
      var exists = Process("models.hv3.stock.stock_movement.Get", {
        wheres: [{ column: "log_source_id", value: src }],
        limit: 1
      })[0];

      if (exists) {
        skipped++;
        continue;
      }

      applied += applySingleConsumableRow({
        id: r.id,
        rfid: r.rfid,
        type: r.type,
        ts: r.creat_time
      });
    }

    return Process("scripts.return.Success", {
      window: win,
      total: rows.length,
      applied: applied,
      skipped: skipped
    }, "ApplyPending done");

  } catch (e) {
    log.Error("%v", "ApplyPending失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}
