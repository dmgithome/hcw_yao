import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadConsumeModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/schedules/consume.js', 'utf8')
  const sandbox: AnyObj = {
    console,
    ...stubs,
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

    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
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
            // 直接调用 TxApply
            return (sandbox as AnyObj).TxApply(payload)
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
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(ret).toContain('最后更新消耗单日志')
    // 应推进到本批最大事件时间
    expect(state.updatedValue).toBe('2025-11-06 09:59:00')
    // 批量插入了3条
    expect(state.inserted.length).toBe(3)
  })

  test('batch insert fails -> downgrade to single create, still advance to max eventTime', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      inserted: [] as any[],
      created: [] as any[],
      updatedValue: undefined as string | undefined,
      makeInsertFail: true,
    }
    const consumableLog = [
      { rfid: 'A', eventTime: '2025-11-06 09:55:00', type: 0 },
      { rfid: 'B', eventTime: '2025-11-06 09:59:00', type: 1 },
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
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
            return (sandbox as AnyObj).TxApply(payload)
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
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(ret).toContain('最后更新消耗单日志')
    // 应推进到本批最大事件时间
    expect(state.updatedValue).toBe('2025-11-06 09:59:00')
    // 降级单条插入了2条
    expect(state.created.length).toBe(2)
  })

  test('missing event time -> throw, no sysconfig advance', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      updatedValue: undefined as string | undefined,
    }
    const consumableLog = [
      { rfid: 'A', type: 0 }, // missing eventTime/createTime
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          default:
            if (name.startsWith('models.')) return []
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(ret).toBeUndefined()
    expect(state.updatedValue).toBeUndefined()
  })

  test('dedupe keeps sysconfig unchanged when no new records', () => {
    const state: AnyObj = {
      sysconfig: { id: 99, value: '2025-11-06 00:00:00' },
      updatedValue: undefined as string | undefined,
    }
    const consumableLog = [
      { rfid: 'A', eventTime: '2025-11-06 09:55:00', type: 0 },
    ]
    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'models.hv3.setting.system.Get':
            return [{ consumeRecord: 1 }]
          case 'models.hv3.setting.sysconfig.Get':
            return [{ id: state.sysconfig.id, value: state.sysconfig.value }]
          case 'scripts.hv3.interface.getSpdUrlByName':
            return [0, true, '']
          case 'scripts.hv3.connect_db.db.getConsumableLog':
            return consumableLog
          case 'models.hv3.log.consumable_log.Get':
            // 已存在同键记录
            return [{ rfid: 'A', creat_time: '2025-11-06 09:55:00' }]
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-11-06 10:00:00'
          default:
            if (name.startsWith('models.')) return []
            if (name.startsWith('scripts.hv3.tx.tx.RunInTx')) throw new Error('should not run tx when newRecords=0')
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadConsumeModule(stubs)
    const ret = sandbox.Get()
    expect(ret).toBeTruthy()
    // 不应推进 sysconfig（按“最后成功持久化的记录时间”语义）
    expect(state.updatedValue).toBeUndefined()
  })
})
