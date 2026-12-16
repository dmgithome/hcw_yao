// SPD 视图处理公共工具函数
// 消除 spdPendingOrder.js, consume.js, pending_inbound_order.js 中的重复代码

/**
 * 时间字符串规范化（不做时区换算）
 * 输入: "2025-07-01T03:24:02.862Z" 或 "2025-07-01 03:24:02"
 * 输出: "2025-07-01 03:24:02"
 */
function normalizeTimeString(str) {
  if (!str) return str;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    return String(str).substring(0, 19);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    return String(str).replace('T', ' ').replace(/Z|([+\-]\d{2}:\d{2})$/, '').substring(0, 19);
  }
  return String(str);
}

/**
 * 时间字符串比较（字典序）
 */
function tsCmp(a, b) {
  var as = String(a || '');
  var bs = String(b || '');
  return as === bs ? 0 : (as < bs ? -1 : 1);
}

/**
 * 时间字符串减去指定分钟数（纯字符串操作，不依赖 Date）
 */
function subtractMinutes(ts, minutes) {
  if (!ts || minutes <= 0) return ts;
  var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(ts);
  if (!m) return ts;

  var Y = parseInt(m[1], 10);
  var Mo = parseInt(m[2], 10);
  var D = parseInt(m[3], 10);
  var H = parseInt(m[4], 10);
  var Mi = parseInt(m[5], 10);
  var S = parseInt(m[6], 10);

  var total = H * 60 + Mi - minutes;

  while (total < 0) {
    total += 24 * 60;
    D -= 1;
    if (D < 1) {
      Mo -= 1;
      if (Mo < 1) { Y -= 1; Mo = 12; }
      D = daysInMonth(Y, Mo);
    }
  }

  H = Math.floor(total / 60);
  Mi = total % 60;
  return Y + '-' + pad2(Mo) + '-' + pad2(D) + ' ' + pad2(H) + ':' + pad2(Mi) + ':' + pad2(S);
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function daysInMonth(Y, Mo) {
  var isLeap = (Y % 4 === 0 && Y % 100 !== 0) || (Y % 400 === 0);
  return [0, 31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Mo];
}

/**
 * 判断是否到达更新时间
 */
function shouldUpdate(job, intervalMinutes) {
  if (!(Number(intervalMinutes) > 0)) return false;
  const prior = Number(getCursorConfig("hcw_poll_" + job).value);
  const elapsed = Date.now() - prior;
  // The view cursor is a business timestamp in a different clock domain.
  return !prior || elapsed < 0 || elapsed >= Number(intervalMinutes) * 60000;
}

// Independent Yao JS contexts cannot share a module-global mutex. A short
// SQLite statement claims the lease. Never hold a writer across SPD I/O.
function claimJob(job) {
  const name = "hcw_job_" + job;
  const token = String(Process("utils.str.UUID"));
  const start = Date.now();
  runBusySafe("DELETE FROM sysconfig WHERE name=? AND CAST(remark AS INTEGER)<?",[name,start-900000]);
  runBusySafe("INSERT INTO sysconfig(name,value,remark) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM sysconfig WHERE name=?)",
    [name,token,String(start),name]);
  const lock = {name,token,start,job};
  return ownsJob(lock) ? lock : null;
}

function ownsJob(lock) {
  const rows = new Query("default").Get({sql:{
    stmt:"SELECT value FROM sysconfig WHERE name=?",args:[lock.name]}});
  return rows.length === 1 && rows[0].value === lock.token;
}

function finishJob(lock, success) {
  if (!lock) return;
  try {
    if (success && ownsJob(lock)) {
      const key = "hcw_poll_" + lock.job;
      runBusySafe("INSERT INTO sysconfig(name,value) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM sysconfig WHERE name=?)",
        [key,String(lock.start),key]);
      runBusySafe("UPDATE sysconfig SET value=? WHERE name=?", [String(lock.start),key]);
    }
  } finally {
    runBusySafe("DELETE FROM sysconfig WHERE name=? AND value=?",[lock.name,lock.token]);
    log.Info("%v","SPD "+lock.job+" success="+success+" elapsed_ms="+(Date.now()-lock.start));
  }
}

// Only replay one atomic SQLite statement after a definite busy rejection.
function runBusySafe(stmt,args) {
  const db = new Query("default");
  for (let i=0; i<3; i++) {
    try { db.Run({sql:{stmt,args}}); return true; }
    catch(e) {
      if (i===2 || !/SQLITE_BUSY|database is locked/i.test(String(e.message))) throw e;
    }
  }
}

/**
 * 获取带回看窗口的查询起始时间
 * @param {string} lastTime - 上次更新时间
 * @param {number} lookbackMinutes - 回看分钟数，默认5
 */
function getQueryBegin(lastTime, lookbackMinutes) {
  if (lookbackMinutes === undefined) lookbackMinutes = 5;
  var normalized = normalizeTimeString(lastTime);
  return subtractMinutes(normalized, lookbackMinutes);
}

/**
 * 推进游标（更新 sysconfig）
 */
function advanceCursor(configName, newValue, existingId) {

  const db=new Query("default");
  db.Run({sql:{stmt:"INSERT INTO sysconfig(name,value) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM sysconfig WHERE name=?)",
    args:[configName,newValue,configName]}});
  db.Run({sql:{stmt:"UPDATE sysconfig SET value=? WHERE name=? AND value<?",args:[newValue,configName,newValue]}});
}

/**
 * 获取游标配置
 */
function getCursorConfig(configName) {
  var config = Process('models.hv3.setting.sysconfig.Get', {
    wheres: [{ column: 'name', value: configName }],
    limit: 1
  })[0];
  return { id: config ? config.id : null, value: config ? config.value : null };
}

/**
 * 获取视图开始时间（兜底）
 */
function getViewBeginTime() {
  var config = Process('models.hv3.setting.sysconfig.Get', {
    wheres: [{ column: 'name', value: 'view_fetch_begin_time' }],
    limit: 1
  })[0];
  return config ? config.value : null;
}

// Yao 框架通过 Process("scripts.hv3.spd.utils.functionName", args) 调用
// 不需要显式导出，直接定义函数即可
