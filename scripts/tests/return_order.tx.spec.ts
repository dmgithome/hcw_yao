import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadSPDModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/spdPendingOrder.js', 'utf8')
  const sandbox: AnyObj = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'spdPendingOrder.js' })
  return sandbox
}

describe('return order: tx advance & merge rfids', () => {
  test('view agg rfids -> flatten -> update existing with merge, advance to max', () => {
    const state: AnyObj = { updates: [] as any[], creates: [] as any[], savedValue: undefined as string|undefined }
    const viewRows = [
      { orderNo: 'RO1', rfids: JSON.stringify(['A','B']), eventTime: '2025-11-06 09:58:00' },
      { orderNo: 'RO2', rfids: JSON.stringify(['C']), eventTime: '2025-11-06 09:59:00' }
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: 8, value: '2025-11-06 00:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
          case 'scripts.hv3.tx.tx.RunInTx': {
            const [fnPath, payload] = args; return (sandbox as AnyObj).TxApplyReturn(payload)
          }
          case 'scripts.hv3.connect_db.db.getPendingReturnOrder':
            return viewRows
          case 'models.hv3.stock.return_order.Get': {
            const q = args[0];
            const orderNo = q?.wheres?.[0]?.value
            if (orderNo === 'RO1') return [{ id: 101, orderNo: 'RO1', rfids: JSON.stringify(['EX']) }]
            return []
          }
          case 'models.hv3.stock.return_order.Update':
            state.updates.push({ id: args[0], payload: args[1] }); return true
          case 'models.hv3.stock.return_order.Create':
            state.creates.push(args[0]); return true
          case 'models.hv3.setting.sysconfig.save':
            state.savedValue = args[0]?.value; return true
          case 'models.hv3.setting.sysconfig.create':
            state.savedValue = args[0]?.value; return true
          default:
            if (name.startsWith('models.')) return []
            return undefined
        }
      },
      log: { Info: ()=>{}, Error: ()=>{} },
    }
    const sandbox = loadSPDModule(stubs)
    const ok = sandbox.updateReturnOrder('2025-11-06 09:00:00')
    expect(ok).toBe(true)
    // RO1 被更新并合并 EX+A+B
    expect(state.updates.length).toBe(1)
    const merged = JSON.parse(state.updates[0].payload.rfids)
    expect(new Set(merged)).toEqual(new Set(['EX','A','B']))
    // RO2 新建 C
    expect(state.creates.length).toBe(1)
    expect(JSON.parse(state.creates[0].rfids)).toEqual(['C'])
    // 游标推进到最大事件时间：09:59:00
    expect(state.savedValue).toBe('2025-11-06 09:59:00')
  })
})

