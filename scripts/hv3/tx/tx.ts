import { RunTransaction } from '@scripts/system/db'
import { Process } from '@yao/yao'

/**
 * 在数据库事务中执行指定脚本函数（通过 Process 调用）
 * - fnPath: 如 "scripts.hv3.schedules.consume.TxApply"
 * - payload: 传递给目标函数的参数
 */
export function RunInTx(fnPath: string, payload?: any) {
  const fun = function () {
    return Process(fnPath, payload)
  }
  return RunTransaction(fun as unknown as (...args: undefined[]) => void)
}

