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
    getCursorConfig: () => ({ id: state.sysconfig?.id || 99, value: state.sysconfig?.value }),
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

describe('consume.Get leak-proof transaction advancing', () => {
  test('success path: batch insert, sysconfig advanced to max eventTime', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      inserted: [] as any[],
      created: [] as any[],
      updatedValue: undefined as string | undefined,
    }

    const consumableLog = [
      { rfid: 'A', RFID: 'A', type: 0, TYPE: 0, eventTime: '2025-11-06 09:55:00' },
      { rfid: 'B', RFID: 'B', type: 0, TYPE: 0, eventTime: '2025-11-06 09:56:00' },
      { rfid: 'C', RFID: 'C', type: 1, TYPE: 1, eventTime: '2025-11-06 09:59:00' },
    ]

    let sandbox: AnyObj
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'models.hv3.log.consumable_log.Get':
            return []
          case 'models.hv3.stock.inventory.Get':
            return []
          case 'models.hv3.stock.inventory.destroywhere':
            return 0
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          case 'scripts.hv3.tx.tx.RunInTx': {
            const [fnPath, payload] = args
            expect(fnPath).toBe('scripts.hv3.schedules.consume.TxApply')
            return sandbox.TxApply(payload)
          }
          case 'models.hv3.log.consumable_log.insert':
            state.inserted.push(...(args[1] || []))
            return true
          case 'models.hv3.log.consumable_log.create':
            state.created.push(args[0])
            return true
          case 'models.hv3.setting.sysconfig.Update':
            state.updatedValue = args[1]?.value
            return true
          case 'models.hv3.setting.sysconfig.Create':
            state.updatedValue = args[0]?.value
            return true
          default:
            if (name.startsWith('models.')) return []
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    expect(ret).toContain('消耗日志处理完成')
    expect(state.updatedValue).toBe('2025-11-06 09:59:00')
    expect(state.inserted.length).toBe(3)
  })

  test('batch insert fails -> downgrade to single create, still advance to max eventTime', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      inserted: [] as any[],
      created: [] as any[],
      updatedValue: undefined as string | undefined,
    }
    const consumableLog = [
      { rfid: 'A', RFID: 'A', eventTime: '2025-11-06 09:55:00', type: 0, TYPE: 0 },
      { rfid: 'B', RFID: 'B', eventTime: '2025-11-06 09:59:00', type: 1, TYPE: 1 },
    ]
    let sandbox: AnyObj
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'models.hv3.log.consumable_log.Get':
            return []
          case 'models.hv3.stock.inventory.Get':
            return []
          case 'models.hv3.stock.inventory.destroywhere':
            return 0
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          case 'scripts.hv3.tx.tx.RunInTx': {
            const [, payload] = args
            return sandbox.TxApply(payload)
          }
          case 'models.hv3.log.consumable_log.insert':
            throw new Error('batch insert fail')
          case 'models.hv3.log.consumable_log.create':
            state.created.push(args[0])
            return true
          case 'models.hv3.setting.sysconfig.Update':
            state.updatedValue = args[1]?.value
            return true
          default:
            if (name.startsWith('models.')) return []
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    expect(ret).toContain('消耗日志处理完成')
    expect(state.updatedValue).toBe('2025-11-06 09:59:00')
    expect(state.created.length).toBe(2)
  })

  test('missing event time -> no crash, graceful handling', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      updatedValue: undefined as string | undefined,
    }
    const consumableLog = [
      { rfid: 'A', RFID: 'A', type: 0, TYPE: 0 }, // missing eventTime
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          default:
            if (name.startsWith('models.')) return []
            return undefined
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    // 缺少 eventTime 的记录应被跳过，不应崩溃
    expect(state.updatedValue).toBeUndefined()
  })

  test('dedupe keeps sysconfig unchanged when no new records', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      updatedValue: undefined as string | undefined,
    }
    const consumableLog = [
      { rfid: 'A', RFID: 'A', eventTime: '2025-11-06 09:55:00', type: 0, TYPE: 0 },
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'models.hv3.log.consumable_log.Get':
            // 已存在同键记录
            return [{ rfid: 'A', creat_time: '2025-11-06 09:55:00' }]
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          default:
            if (name.startsWith('models.')) return []
            return undefined
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs, state)
    const ret = sandbox.Get()
    expect(ret).toBeTruthy()
    expect(state.updatedValue).toBeUndefined()
  })
})
