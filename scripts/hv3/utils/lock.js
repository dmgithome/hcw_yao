// 全局锁（跨脚本调用共享）
// 目的：避免多个定时任务同时写 SQLite 导致锁竞争
//
// 说明：
// - 不能依赖脚本内全局变量（在 Yao 的执行模型下可能无法跨调用保留）
// - 使用 stores.cache 作为共享存储：value 存 expireAt，靠时间戳判断是否过期

var LOCK_PREFIX = "hv3_lock:";

function nowMs() {
  return Date.now ? Date.now() : new Date().getTime();
}

function toKey(key) {
  return LOCK_PREFIX + String(key || "").trim();
}

function parseExpireAt(raw) {
  if (raw === undefined || raw === null) return 0;
  var s = String(raw);
  if (!s) return 0;
  try {
    var obj = JSON.parse(s);
    if (obj && obj.expireAt !== undefined && obj.expireAt !== null) {
      var n = Number(obj.expireAt);
      return isNaN(n) ? 0 : n;
    }
  } catch (e) {}
  var n2 = Number(s);
  return isNaN(n2) ? 0 : n2;
}

/**
 * 尝试获取锁
 * @param {string} key 锁名
 * @param {number} ttlMs 超时时间（毫秒）
 * @returns {boolean} true=获取成功；false=已有持有者且未过期
 */
function tryAcquire(key, ttlMs) {
  var k = String(key || "").trim();
  if (!k) return false;

  var ttl = Number(ttlMs);
  if (!ttl || ttl <= 0) ttl = 60000;

  var now = nowMs();
  var storeKey = toKey(k);

  var raw = null;
  try {
    raw = Process("stores.cache.Get", storeKey);
  } catch (e) {
    raw = null;
  }

  var curExpireAt = parseExpireAt(raw);
  if (curExpireAt && curExpireAt > now) {
    return false;
  }

  var expireAt = now + ttl;
  var ttlSeconds = Math.ceil(ttl / 1000);
  if (!ttlSeconds || ttlSeconds <= 0) ttlSeconds = 1;

  try {
    Process("stores.cache.Set", storeKey, JSON.stringify({ expireAt: expireAt }), ttlSeconds);
    return true;
  } catch (e) {
    // 若缓存不可用，退化为“无锁”，不要阻塞主流程
    return true;
  }
}

/**
 * 释放锁
 * @param {string} key 锁名
 * @returns {boolean}
 */
function release(key) {
  var k = String(key || "").trim();
  if (!k) return false;
  var storeKey = toKey(k);
  try {
    Process("stores.cache.Del", storeKey);
  } catch (e) {}
  return true;
}
