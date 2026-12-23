/**
 * 应用启动脚本（占位实现）
 * 目的：满足 app.yao 中 `startup: "scripts.startup.run"` 的加载要求，
 * 避免因脚本缺失导致的 `Custom Startup: Exception|404: scripts.startup not loaded` 错误。
 *
 * 注意：如需在启动阶段执行初始化逻辑（例如数据预热、缓存构建等），
 * 可在本函数内补充，务必做好 try/catch，防止异常阻塞服务启动。
 */
import { Process, Query } from '@yaoapps/client'

function isSqliteDriver(): boolean {
  try {
    const driver = String(Process('utils.env.Get', 'YAO_DB_DRIVER') || '')
    return /sqlite/i.test(driver)
  } catch (_) {
    return false
  }
}

function safePragma(query: Query, stmt: string) {
  try {
    query.Run({ sql: { stmt } })
    return true
  } catch (_) {
    return false
  }
}

function initSqlitePragmas() {
  if (!isSqliteDriver()) return

  try {
    const query = new Query('default')
    // 这些 PRAGMA 有的“持久化到db”，有的“连接级”；启动时先做一次兜底
    safePragma(query, 'PRAGMA journal_mode=WAL;')
    safePragma(query, 'PRAGMA busy_timeout=200;')
    safePragma(query, 'PRAGMA foreign_keys=ON;')
    safePragma(query, 'PRAGMA synchronous=NORMAL;')
    safePragma(query, 'PRAGMA cache_size=-64000;')
    console.log('[startup] SQLite PRAGMA 初始化完成')
  } catch (err) {
    console.log('[startup] SQLite PRAGMA 初始化失败：' + (err as Error).message)
  }
}

function ensureGateUnclaimedTable() {
  if (!isSqliteDriver()) return

  const query = new Query('default')
  query.Run({
    sql: {
      stmt: `CREATE TABLE IF NOT EXISTS gate_unclaimed_record (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id VARCHAR(64) NOT NULL UNIQUE,
        device_id VARCHAR(128) NOT NULL,
        batch_id INTEGER NOT NULL,
        rfid VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL DEFAULT '',
        code VARCHAR(255) NOT NULL DEFAULT '',
        spec VARCHAR(255) NOT NULL DEFAULT '',
        manufacturer VARCHAR(255) NOT NULL DEFAULT '',
        unit VARCHAR(64) NOT NULL DEFAULT '',
        batch VARCHAR(255) NOT NULL DEFAULT '',
        detected_at VARCHAR(32) NOT NULL,
        detected_ts INTEGER NOT NULL,
        silent_record_only INTEGER NOT NULL DEFAULT 0,
        batch_in_stock_count INTEGER NOT NULL DEFAULT 1,
        cooldown_suppressed_count INTEGER NOT NULL DEFAULT 0,
        detail_json TEXT NOT NULL DEFAULT '',
        handling_method VARCHAR(32) NULL,
        handler_id INTEGER NULL,
        handler_name VARCHAR(128) NULL,
        handle_remark VARCHAR(500) NULL,
        handled_at VARCHAR(32) NULL,
        created_at VARCHAR(32) NOT NULL
      )`
    }
  })
  query.Run({ sql: { stmt: 'CREATE INDEX IF NOT EXISTS gate_unclaimed_record_rfid_idx ON gate_unclaimed_record (rfid)' } })
  query.Run({ sql: { stmt: 'CREATE INDEX IF NOT EXISTS gate_unclaimed_record_detected_at_idx ON gate_unclaimed_record (detected_at)' } })
  query.Run({ sql: { stmt: 'CREATE INDEX IF NOT EXISTS gate_unclaimed_record_device_id_idx ON gate_unclaimed_record (device_id)' } })
  query.Run({ sql: { stmt: 'CREATE INDEX IF NOT EXISTS gate_unclaimed_record_handling_method_idx ON gate_unclaimed_record (handling_method)' } })
  console.log('[startup] gate_unclaimed_record 表结构校验完成')
}

export function run() {
  try {
    initSqlitePragmas()
    ensureGateUnclaimedTable()
    console.log('[startup] 应用启动脚本已加载')
  } catch (err) {
    // 使用容错日志而非抛出，避免阻塞主进程
    console.log('[startup] 初始化异常：' + (err as Error).message)
  }
}
