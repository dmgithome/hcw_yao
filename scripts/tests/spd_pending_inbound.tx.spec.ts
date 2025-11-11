import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadSpdPendingModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/spdPendingOrder.js', 'utf8')
  const sandbox: AnyObj = { console, ...stubs }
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

