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
    getCursorConfig: () => ({ id: state.sysconfig?.id || 1, value: state.sysconfig?.value || '2025-11-06 08:00:00' }),
    advanceCursor: (_: string, v: string) => { state.updatedValue = v },
    getViewBeginTime: () => '2025-11-06 00:00:00',
    shouldUpdate: () => true,
  }
}

function loadConsumeModule(stubs: AnyObj, state: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/consume.js', 'utf8')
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
  vm.runInContext(code, sandbox, { filename: 'consume.js' })
  return sandbox
}

describe('consume.apply -> inventory status/movement update', () => {
  test('TYPE==0 consume: inStock -> consumed, loc unchanged, movement Consume', () => {
    const state: AnyObj = { updates: [], movements: [], sysconfig: { id: 1, value: '2025-11-06 08:00:00' } }
    const logs = [ { RFID: 'RF1', rfid: 'RF1', TYPE: 0, type: 0, eventTime: '2025-11-06 09:30:00' } ]

    let sandbox: AnyObj
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get': return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get': return [{ id: 1, value: '2025-11-06 08:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName': return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog': return logs
          case 'models.hv3.log.consumable_log.Get': return []
          case 'models.hv3.stock.inventory.Get':
            return [{ id: 10, rfid: 'RF1', current_location_id: 'loc_or_1', status: 'inStock' }]
          case 'models.hv3.stock.inventory.Update':
            state.updates.push({ id: args[0], patch: args[1] }); return true
          case 'models.hv3.stock.stock_movement.Create':
            state.movements.push(args[0]); return true
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone': return '2025-11-06 10:00:00'
          case 'models.hv3.log.consumable_log.insert': return true
          case 'scripts.hv3.tx.tx.RunInTx':
            const [, payload] = args; return sandbox.TxApply(payload)
          default:
            if (name.startsWith('models.')) return []
            return true
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    expect(state.updates).toContainEqual({ id: 10, patch: { status: 'consumed' } })
    expect(state.movements[0]).toMatchObject({
      rfid: 'RF1', operation_type: 'Consume', status_from: 'inStock', status_to: 'consumed',
      location_from_id: 'loc_or_1', location_to_id: 'loc_or_1'
    })
    expect(ret).toContain('消耗日志处理完成')
  })

  test('TYPE==1 consume return: consumed -> usedReturn, loc unchanged, movement ReturnUsed', () => {
    const state: AnyObj = { updates: [], movements: [], sysconfig: { id: 1, value: '2025-11-06 08:00:00' } }
    const logs = [ { RFID: 'RF2', rfid: 'RF2', TYPE: 1, type: 1, eventTime: '2025-11-06 09:40:00' } ]
    let sandbox: AnyObj
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get': return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get': return [{ id: 1, value: '2025-11-06 08:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName': return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog': return logs
          case 'models.hv3.log.consumable_log.Get': return []
          case 'models.hv3.stock.inventory.Get':
            return [{ id: 11, rfid: 'RF2', current_location_id: 'loc_or_1', status: 'consumed' }]
          case 'models.hv3.stock.inventory.Update':
            state.updates.push({ id: args[0], patch: args[1] }); return true
          case 'models.hv3.stock.stock_movement.Create':
            state.movements.push(args[0]); return true
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone': return '2025-11-06 10:00:00'
          case 'models.hv3.log.consumable_log.insert': return true
          case 'scripts.hv3.tx.tx.RunInTx':
            const [, payload] = args; return sandbox.TxApply(payload)
          default:
            if (name.startsWith('models.')) return []
            return true
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    expect(state.updates).toContainEqual({ id: 11, patch: { status: 'usedReturn' } })
    expect(state.movements[0]).toMatchObject({
      rfid: 'RF2', operation_type: 'ReturnUsed', status_from: 'consumed', status_to: 'usedReturn',
      location_from_id: 'loc_or_1', location_to_id: 'loc_or_1'
    })
    expect(ret).toContain('消耗日志处理完成')
  })
})
