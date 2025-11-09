import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadConsumeModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/consume.js', 'utf8')
  const sandbox: AnyObj = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'consume.js' })
  return sandbox
}

describe('consume.apply -> inventory status/movement update', () => {
  test('TYPE==0 consume: inStock -> consumed, loc unchanged, movement Consume', () => {
    const state: AnyObj = { updates: [], movements: [] }
    const logs = [ { RFID: 'RF1', TYPE: 0, eventTime: '2025-11-06 09:30:00' } ]

    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get': return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get': return [{ id: 1, value: '2025-11-06 08:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName': return [0, true, '']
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
            const [fn, payload] = args; return (sandbox as AnyObj).TxApply(payload)
          default:
            if (name.startsWith('models.')) return []
            return true
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(state.updates).toContainEqual({ id: 10, patch: { status: 'consumed' } })
    expect(state.movements[0]).toMatchObject({
      rfid: 'RF1', operation_type: 'Consume', status_from: 'inStock', status_to: 'consumed',
      location_from_id: 'loc_or_1', location_to_id: 'loc_or_1'
    })
    expect(ret).toContain('最后更新消耗单日志')
  })

  test('TYPE==1 consume return: consumed -> usedReturn, loc unchanged, movement ReturnUsed', () => {
    const state: AnyObj = { updates: [], movements: [] }
    const logs = [ { RFID: 'RF2', TYPE: 1, eventTime: '2025-11-06 09:40:00' } ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get': return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get': return [{ id: 1, value: '2025-11-06 08:00:00' }]
          case 'scripts.hv3.interface.getSpdUrlByName': return [0, true, '']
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
            const [fn, payload] = args; return (sandbox as AnyObj).TxApply(payload)
          default:
            if (name.startsWith('models.')) return []
            return true
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(state.updates).toContainEqual({ id: 11, patch: { status: 'usedReturn' } })
    expect(state.movements[0]).toMatchObject({
      rfid: 'RF2', operation_type: 'ReturnUsed', status_from: 'consumed', status_to: 'usedReturn',
      location_from_id: 'loc_or_1', location_to_id: 'loc_or_1'
    })
    expect(ret).toContain('最后更新消耗单日志')
  })
})

