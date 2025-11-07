import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadInboundModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/stock/pending_inbound_order.js', 'utf8')
  const sandbox: AnyObj = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'pending_inbound_order.js' })
  return sandbox
}

describe('pending inbound: tx advance & lookback', () => {
  test('view path inserts and advance to max eventTime', () => {
    const state: AnyObj = { created: [] as any[], savedValue: undefined as string|undefined }
    const rows = [
      { orderNo: 'PO1', name:'N', rfid: 'X1', spec:'S', batch:'B', quantity:1, unit:'U', eventTime: '2025-11-06 09:55:00' },
      { orderNo: 'PO1', name:'N', rfid: 'X2', spec:'S', batch:'B', quantity:1, unit:'U', eventTime: '2025-11-06 09:59:00' },
      { orderNo: 'PO2', name:'N', rfid: 'Y1', spec:'S', batch:'B', quantity:1, unit:'U', eventTime: '2025-11-06 09:58:00' },
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: 7, value: '2025-11-06 00:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
          case 'scripts.hv3.connect_db.db.getPendingInboundOrder':
            return rows
          case 'scripts.return.Success':
            return { status: 200, data: args[0] }
          case 'models.hv3.stock.pending_inbound_order.Create':
            state.created.push(args[0]); return 1
          case 'scripts.hv3.tx.tx.RunInTx': {
            const [, payload] = args as [string, any]
            // 模拟事务：创建所有并推进到最大事件时间
            const rows = payload?.rows || []
            rows.forEach((r: any)=> state.created.push(r))
            const max = rows.map((r: any)=> r.eventTime).sort((a:string,b:string)=> a<b?-1:a>b?1:0).at(-1)
            if (payload?.sysconfigId) state.savedValue = max
            else state.savedValue = max
            return true
          }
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
    const sandbox = loadInboundModule(stubs)
    sandbox.updatePendingInboundOrder('2025-11-06 09:00:00')
    expect(state.created.length).toBe(3)
    expect(state.savedValue).toBe('2025-11-06 09:59:00')
  })
})
