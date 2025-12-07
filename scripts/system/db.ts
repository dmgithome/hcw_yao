import { Query } from '@yaoapps/client';
import { IsMysql, IsPg } from '@scripts/system/lib';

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
  const t = new Query();
  const ismysql = IsMysql();
  const ispg = IsPg();
  if (ismysql) {
    t.Run({
      sql: {
        stmt: 'START TRANSACTION;'
      }
    });
  } else if (ispg) {
    t.Run({
      sql: {
        stmt: 'BEGIN;'
      }
    });
  }
  try {
    // var firstParam = Array.prototype.shift.call(arguments);
    const ret = fun(...args);

    if (ismysql || ispg) {
      t.Run({
        sql: {
          stmt: 'COMMIT;'
        }
      });
    }
    return ret;
  } catch (error) {
    if (ismysql || ispg) {
      t.Run({
        sql: {
          stmt: 'ROLLBACK;'
        }
      });
    }
    throw error;
  }
}

/**
 * 【安全】允许清空的表白名单
 * 警告：禁止对外 HTTP 接口直接透传表名到此函数
 */
const CLEAN_TABLE_WHITELIST = [
  'system.font',
  'system.cache',
  'system.temp',
  // 根据实际需要添加其他允许清空的表
];

/**
 * clean the table content directly,use it carefully
 *
 * yao run scripts.system.db.cleanTable system.font
 * @param {string} tableName
 * @returns
 */
export function cleanTable(tableName: string) {
  // 【安全】白名单校验 - 防止SQL注入
  if (!CLEAN_TABLE_WHITELIST.includes(tableName)) {
    throw new Error(`[Security] cleanTable 拒绝执行：表 "${tableName}" 不在白名单中。如需添加，请修改 CLEAN_TABLE_WHITELIST`);
  }
  const query = new Query('default');
  // use statement
  const data = query.Run({
    sql: { stmt: `delete from ${tableName}` }
  });
  return data;
}
