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
    safePragma(query, 'PRAGMA busy_timeout=30000;')
    safePragma(query, 'PRAGMA foreign_keys=ON;')
    safePragma(query, 'PRAGMA synchronous=NORMAL;')
    safePragma(query, 'PRAGMA cache_size=-64000;')
    console.log('[startup] SQLite PRAGMA 初始化完成')
  } catch (err) {
    console.log('[startup] SQLite PRAGMA 初始化失败：' + (err as Error).message)
  }
}

export function run() {
  try {
    initSqlitePragmas()
    console.log('[startup] 应用启动脚本已加载')
  } catch (err) {
    // 使用容错日志而非抛出，避免阻塞主进程
    console.log('[startup] 初始化异常：' + (err as Error).message)
  }
}
