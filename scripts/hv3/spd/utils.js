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
function shouldUpdate(lastTime, intervalMinutes) {
  if (!lastTime || !intervalMinutes) return false;
  var lastUpdate = new Date(lastTime);
  var nextUpdate = new Date(lastUpdate.getTime() + intervalMinutes * 60000);
  return new Date() >= nextUpdate;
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
