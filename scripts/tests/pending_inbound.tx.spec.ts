import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

// utils mock 工厂函数
function createUtilsMock(state: AnyObj) {
  return {
    normalizeTimeString: (s: string) => s ? String(s).substring(0, 19).replace('T', ' ') : s,
    tsCmp: (a: string, b: string) => a === b ? 0 : (a < b ? -1 : 1),
    subtractMinutes: (ts: string) => ts,
    getQueryBegin: (ts: string) => ts,
    getCursorConfig: () => ({ id: state.sysconfig?.id || 7, value: state.sysconfig?.value || '2025-11-06 00:00:00' }),
    advanceCursor: (_: string, v: string) => { state.savedValue = v },
    getViewBeginTime: () => null,
  }
}

function loadInboundModule(stubs: AnyObj, state: AnyObj) {
  const code = readFileSync('scripts/hv3/stock/pending_inbound_order.js', 'utf8')
  const utilsMock = createUtilsMock(state)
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
  vm.runInContext(code, sandbox, { filename: 'pending_inbound_order.js' })
  return sandbox
}

describe('pending inbound: tx advance & lookback', () => {
  test('view path inserts and advance to max eventTime', () => {
    const state: AnyObj = {
      created: [] as any[],
      savedValue: undefined as string|undefined,
      sysconfig: { id: 7, value: '2025-11-06 00:00:00' }
    }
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
            return [true, '']
          case 'scripts.hv3.connect_db.db.getPendingInboundOrder':
            return rows
          case 'scripts.return.Success':
            return { status: 200, data: args[0], message: args[1] }
          case 'scripts.return.Error':
            return { status: args[1], data: args[0], message: args[2] }
          case 'models.hv3.stock.pending_inbound_order.Create':
            state.created.push(args[0]); return 1
          case 'scripts.hv3.tx.tx.RunInTx': {
            const [, payload] = args as [string, any]
            const txRows = payload?.rows || []
            txRows.forEach((r: any)=> state.created.push(r))
            const max = txRows.map((r: any)=> r.eventTime).sort((a:string,b:string)=> a<b?-1:a>b?1:0).at(-1)
            state.savedValue = max
            return true
          }
          case 'models.hv3.setting.sysconfig.save':
            state.savedValue = args[0]?.value; return true
          case 'models.hv3.setting.sysconfig.Update':
            state.savedValue = args[1]?.value; return true
          case 'models.hv3.setting.sysconfig.create':
            state.savedValue = args[0]?.value; return true
          default:
            if (name.startsWith('models.')) return []
            return undefined
        }
      },
      log: { Info: ()=>{}, Error: ()=>{} },
    }
    const sandbox = loadInboundModule(stubs, state)
    sandbox.updatePendingInboundOrder('2025-11-06 09:00:00')
    expect(state.created.length).toBe(3)
    expect(state.savedValue).toBe('2025-11-06 09:59:00')
  })
})
