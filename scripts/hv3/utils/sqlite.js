// SQLite 相关工具：规避 `too many SQL variables`
// 用法示例：
//   const batchSize = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', cols.length, 1800)
//   const inSize = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', 50000)

let __cachedDbDriver = null;

function getDbDriver() {
  if (__cachedDbDriver !== null) return __cachedDbDriver;
  try {
    __cachedDbDriver = String(Process("utils.env.Get", "YAO_DB_DRIVER") || "");
  } catch (e) {
    __cachedDbDriver = "";
  }
  return __cachedDbDriver;
}

function isSqlite() {
  return /sqlite/i.test(getDbDriver());
}

function getSafeSqlVarLimit() {
  // 留出余量，避免不同 handler 额外占位符导致临界失败
  return isSqlite() ? 900 : 50000;
}

function getSafeInBatchSize(preferredSize) {
  const preferred = Math.max(0, parseInt(preferredSize, 10) || 0);
  if (!isSqlite()) return preferred > 0 ? preferred : 50000;
  const safe = getSafeSqlVarLimit();
  return preferred > 0 ? Math.min(preferred, safe) : safe;
}

function getSafeInsertBatchSize(columnCount, preferredRows) {
  const cols = Math.max(1, parseInt(columnCount, 10) || 1);
  const preferred = Math.max(0, parseInt(preferredRows, 10) || 0);

  if (!isSqlite()) return preferred > 0 ? preferred : 1000;

  const limit = getSafeSqlVarLimit();
  const computed = Math.max(1, Math.floor(limit / cols));
  if (preferred > 0) {
    return Math.max(1, Math.min(preferred, computed));
  }
  return computed;
}

function splitToChunks(list, chunkSize) {
  const arr = Array.isArray(list) ? list : [];
  const size = Math.max(1, parseInt(chunkSize, 10) || 1);
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function batchInsert(processName, columns, values, preferredRows) {
  const cols = Array.isArray(columns) ? columns : [];
  const rows = Array.isArray(values) ? values : [];
  if (!processName || cols.length === 0 || rows.length === 0) return 0;

  const batchSize = getSafeInsertBatchSize(cols.length, preferredRows);
  let batches = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    Process(processName, cols, chunk);
    batches++;
  }
  return batches;
}

// Yao 框架通过 Process("scripts.hv3.utils.sqlite.functionName", args) 调用
// 不需要显式导出，直接定义函数即可

