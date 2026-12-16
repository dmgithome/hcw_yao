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
    if (!spdUtilsCall("shouldUpdate", "consume", consumeInterval)) {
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

// Yao 0.10.4, SQLite. Scheduled, manual and catch-up jobs share one writer.
// Keep the previous getConsumeConfig() and spdUtilsCall() from the field version.
function normalizeAndDedup(rows) {
  if (!Array.isArray(rows)) throw new Error("读取 SPD 消耗视图失败");
  const seen = new Map(), out = [];
  for (const row of rows) {
    const raw = String(row.eventTime || row.creat_time || "").replace("T", " ");
    const ts = raw.slice(0,19);
    const tag = String(row.rfid || "").trim();
    const code = String(row.code || "").trim();
    if (!tag || !code || !/^[01]$/.test(String(row.type)) ||
        !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(ts))
      throw new Error("消耗行缺少有效标签、编码、时间或方向，保留同步进度");
    const instant=Date.parse(ts.replace(" ","T")+"Z");
    if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0,19).replace("T"," ")!==ts)
      throw new Error("消耗事件时间无效");
    const key = JSON.stringify([tag,ts]);
    const signature = JSON.stringify([raw,code,Number(row.type)]);
    if (seen.has(key)) {
      if (seen.get(key) !== signature) throw new Error("同秒有不同消耗事件，需核对");
      continue;
    }
    seen.set(key,signature);
    out.push({rfid:tag,code:code,creat_time:ts,type:Number(row.type)});
  }
  return out.sort((a,b)=> a.creat_time < b.creat_time ? -1 : a.creat_time > b.creat_time ? 1 : 0);
}

function syncRows(rows, existingOnly) {
  const data = normalizeAndDedup(rows);
  const db = new Query("default");
  const list = [];
  let count = 0, applied = 0;
  for (let start=0; start<data.length; start+=250) {
    const batch = data.slice(start,start+250);
    const args = [JSON.stringify(batch.map(e=>[e.code,e.rfid,e.type,e.creat_time]))];
    const from = " FROM json_each(?) j JOIN consumableLog c ON c.rfid=json_extract(j.value,'$[1]')" +
      " AND c.creat_time=json_extract(j.value,'$[3]') AND c.type=json_extract(j.value,'$[2]')";
    const existing = db.Get({sql:{stmt:"SELECT DISTINCT j.key AS pos" + from,args}}) || [];
    const ids = new Set(existing.map(x=>Number(x.pos)));
    const movementCount = () => Number(db.Get({sql:{stmt:"SELECT count(*) AS n" + from +
      " JOIN stock_movement m INDEXED BY stock_movement_log_source_id_index ON m.log_source_id='consumable_log&'||c.id",args}})[0].n);
    const before = movementCount();
    spdUtilsCall("runBusySafe","INSERT INTO legacy_event(code,rfid,kind,at,existing_only) " +
      "SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]')," +
      "json_extract(value,'$[3]'),? FROM json_each(?) ORDER BY key", [existingOnly?1:0,args[0]]);
    applied += movementCount()-before;
    if (!existingOnly) batch.forEach((r,i)=>{
      if (!ids.has(i)) { count++; if(list.length<200) list.push(r); }
    });
  }
  if (data.length && !existingOnly) {
    // Commit the high-water mark only after all batches succeeded. Safe to retry any prefix.
    const last = data[data.length-1].creat_time;
    db.Run({sql:{stmt:"INSERT INTO sysconfig(name,value) SELECT 'lastupdateconsumedate',? " +
      "WHERE NOT EXISTS(SELECT 1 FROM sysconfig WHERE name='lastupdateconsumedate')",args:[last]}});
    db.Run({sql:{stmt:"UPDATE sysconfig SET value=? WHERE name='lastupdateconsumedate' AND value<?",args:[last,last]}});
  }
  return {count,list,applied,total:data.length};
}

function Get() {
  const config = getConsumeConfig();
  if (!config.shouldRun) return config.reason;
  const lock = spdUtilsCall("claimJob","consume");
  if (!lock) return "消耗任务正在执行";
  let success = false;
  try {
    const raw = Process("scripts.hv3.connect_db.db.getConsumableLog",config.queryBegin);
    if (!spdUtilsCall("ownsJob",lock)) throw new Error("消耗任务已失效");
    log.Info("%v","SPD consume read_ms="+(Date.now()-lock.start));
    const result = syncRows(raw,false);
    success = true;
    return "消耗日志处理完成: "+result.count+" 条，应用 "+result.applied+" 条";
  } finally { spdUtilsCall("finishJob",lock,success); }
}

function TriggerOnce(startDate) {
  const lock = spdUtilsCall("claimJob","consume");
  if (!lock) return Process("scripts.return.Error",null,409,"消耗任务正在执行");
  try {
    const since = startDate || spdUtilsCall("getViewBeginTime");
    if (!since) return Process("scripts.return.Error",null,400,"未设置视图统一开始时间");
    const cursor = spdUtilsCall("getCursorConfig","lastupdateconsumedate").value;
    if (cursor && spdUtilsCall("normalizeTimeString",since)>spdUtilsCall("normalizeTimeString",cursor))
      return Process("scripts.return.Error",null,409,"不能越过现有业务游标");
    const raw = Process("scripts.hv3.connect_db.db.getConsumableLog",spdUtilsCall("getQueryBegin",since,5));
    if (!spdUtilsCall("ownsJob",lock)) throw new Error("消耗任务已失效");
    return Process("scripts.return.Success",syncRows(raw,false),"消耗记录已拉取并核对");
  } catch(e) {
    return Process("scripts.return.Error",null,500,"消耗同步未完成，请核账并重试");
  } finally { spdUtilsCall("finishJob",lock,false); }
}

function ApplyPending(minutes) {
  const lock = spdUtilsCall("claimJob","consume");
  if (!lock) return Process("scripts.return.Error",null,409,"消耗任务正在执行");
  try {
    const win = Number(minutes)>0?Number(minutes):10;
    const end = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const begin = spdUtilsCall("subtractMinutes",end,win);
    const rows = new Query("default").Get({sql:{
      stmt:"SELECT DISTINCT code,rfid,type,creat_time FROM consumableLog WHERE creat_time BETWEEN ? AND ? ORDER BY creat_time",
      args:[begin,end]}}) || [];
    const result = syncRows(rows,true);
    return Process("scripts.return.Success",{window:win,total:result.total,applied:result.applied,
      skipped:result.total-result.applied},"已检查消耗和退费流水");
  } catch(e) {
    return Process("scripts.return.Error",null,500,"补偿未完成，请核账并重试");
  } finally { spdUtilsCall("finishJob",lock,false); }
}
