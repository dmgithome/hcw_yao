import { Query } from '@yaoapps/client';
import { IsMysql, IsPg, IsSqlite } from '@scripts/system/lib';

function safeRun(query: Query, stmt: string) {
  return query.Run({ sql: { stmt } });
}

function initSqliteConnection(query: Query) {
  // 连接级 PRAGMA：每个连接都要设置（事务连接至少覆盖）
  try {
    safeRun(query, 'PRAGMA journal_mode=WAL;');
  } catch (e) {
    // ignore
  }
  try {
    safeRun(query, 'PRAGMA busy_timeout=30000;');
  } catch (e) {
    // ignore
  }
  try {
    safeRun(query, 'PRAGMA foreign_keys=ON;');
  } catch (e) {
    // ignore
  }
  try {
    safeRun(query, 'PRAGMA synchronous=NORMAL;');
  } catch (e) {
    // ignore
  }
  try {
    safeRun(query, 'PRAGMA cache_size=-64000;');
  } catch (e) {
    // ignore
  }
}

/**
 * Run db transaction
 *
 * support mysql/postgres/sqlite
 * @param {Function} fun
 * @param  {...any} args
 * @returns
 */
export function RunTransaction(
  fun: (...args: undefined[]) => void,
  ...args: undefined[]
) {
  const ismysql = IsMysql();
  const ispg = IsPg();
  const issqlite = IsSqlite();
  const t = new Query();

  if (issqlite) {
    initSqliteConnection(t);
  }

  // 开启事务
  if (ismysql) {
    safeRun(t, 'START TRANSACTION;');
  } else if (ispg) {
    safeRun(t, 'BEGIN;');
  } else if (issqlite) {
    safeRun(t, 'BEGIN TRANSACTION;');
  }

  try {
    const ret = fun(...args);

    // 提交事务
    if (ismysql || ispg || issqlite) {
      safeRun(t, 'COMMIT;');
    }
    return ret;
  } catch (error) {
    // 回滚事务
    if (ismysql || ispg || issqlite) {
      safeRun(t, 'ROLLBACK;');
    }
    throw error;
  }
}

/**
 * 【安全】允许清空的表白名单
 * 警告：禁止对外 HTTP 接口直接透传表名到此函数
 */
const CLEAN_TABLE_WHITELIST = [
  'admin_menu',
  'system_font',
  'system.font',
  'system.cache',
  'system.temp',
  // 根据实际需要添加其他允许清空的表
];

/**
 * clean the table content directly,use it carefully
 *
 * yao run scripts.system.db.cleanTable system_font
 * @param {string} tableName
 * @returns
 */
export function cleanTable(tableName: string) {
  // 【安全】白名单校验 - 防止SQL注入
  if (!CLEAN_TABLE_WHITELIST.includes(tableName)) {
    throw new Error(
      `[Security] cleanTable 拒绝执行：表 "${tableName}" 不在白名单中。如需添加，请修改 CLEAN_TABLE_WHITELIST`
    );
  }
  const query = new Query('default');
  const data = query.Run({
    sql: { stmt: `delete from ${tableName}` }
  });
  return data;
}
