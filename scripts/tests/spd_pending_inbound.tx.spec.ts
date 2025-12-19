import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

// utils mock
const utilsMock = {
  normalizeTimeString: (s: string) => s ? String(s).substring(0, 19).replace('T', ' ') : s,
  tsCmp: (a: string, b: string) => a === b ? 0 : (a < b ? -1 : 1),
  subtractMinutes: (ts: string) => ts,
  getQueryBegin: (ts: string) => ts,
  getCursorConfig: () => ({ id: 1, value: '2025-11-06 00:00:00' }),
  advanceCursor: () => {},
  getViewBeginTime: () => null,
}

function loadSpdPendingModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/spdPendingOrder.js', 'utf8')
  const originalProcess = stubs.Process
  const wrappedProcess = (name: string, ...args: any[]) => {
    if (name === 'scripts.hv3.spd.utils') return utilsMock
    return originalProcess(name, ...args)
  }
  const sandbox: AnyObj = {
    console,
    ...stubs,
    Process: wrappedProcess,
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'spdPendingOrder.js' })
  return sandbox
}

describe('TxApplyPendingInbound 幂等插入', () => {
  test('重复事务不会二次创建相同 (orderNo, rfid)', () => {
    const createdKeys = new Set<string>()

    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.stock.pending_inbound_order.Get': {
            const payload = args[0] || {}
            const wheres = payload.wheres || []
            const orderNo = (wheres.find((w:any)=>w.column==='orderNo')||{}).value
            const rfid = (wheres.find((w:any)=>w.column==='rfid')||{}).value
            const key = `${orderNo}|${rfid}`
            return createdKeys.has(key) ? [{ id: 1, type: 'pending' }] : []
          }
          case 'models.hv3.stock.pending_inbound_order.Update':
            return 1
          case 'models.hv3.stock.pending_inbound_order.Create': {
            const rec = args[0] || {}
            const key = `${rec.orderNo}|${rec.rfid}`
            createdKeys.add(key)
            return 1
          }
          default:
            return undefined
        }
      },
      log: { Error: ()=>{}, Warn: ()=>{} },
    }

    const sandbox = loadSpdPendingModule(stubs)
    const rows = [
      { orderNo: 'RK2025111000002', rfid: 'R1', name:'X', eventTime: '2025-11-10 09:00:00' },
      { orderNo: 'RK2025111000002', rfid: 'R2', name:'X', eventTime: '2025-11-10 09:01:00' },
    ]

    // 第一次事务：应创建2条
    sandbox.TxApplyPendingInbound({ rows })
    expect(createdKeys.size).toBe(2)

    // 第二次事务（重复相同rows）：不应新增
    sandbox.TxApplyPendingInbound({ rows })
    expect(createdKeys.size).toBe(2)
  })
})
