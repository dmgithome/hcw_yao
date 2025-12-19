import { readFileSync } from 'fs'
import vm from 'vm'

type AnyObj = Record<string, any>

function loadInventoryTaskModule(stubs: AnyObj) {
  const code = readFileSync('scripts/hv3/stock/inventory_task.js', 'utf8')
  const sandbox: AnyObj = {
    console,
    ...stubs,
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'inventory_task.js' })
  return sandbox
}

describe('inventory_task sqlite variable limit', () => {
  test('createTask splits bulk Insert to avoid "too many SQL variables"', () => {
    const state: AnyObj = {
      inventoryReturned: false,
      insertCalls: [] as Array<{ columns: any[]; values: any[] }>,
    }

    const inventory = Array.from({ length: 120 }, (_, i) => ({
      id: i + 1,
      rfid: `R${i + 1}`,
      code: `C${i + 1}`,
      status: 'inStock',
      current_location_id: 1,
      name: '耗材',
    }))

    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'utils.env.Get':
            return 'sqlite3'
          case 'models.hv3.stock.inventory_task.Get':
            return []
          case 'models.hv3.stock.locations.Get':
            return [{ id: '1', name: '一级库' }]
          case 'models.hv3.stock.inventory.Get':
            if (state.inventoryReturned) return []
            state.inventoryReturned = true
            return inventory
          case 'models.hv3.dictionary.all.Get':
            return []
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-12-18 00:00:00'
          case 'models.hv3.stock.inventory_task.Create':
            return true
          case 'models.hv3.stock.inventory_task_detail.Insert': {
            const [columns, values] = args as [any[], any[]]
            state.insertCalls.push({ columns, values })
            // 模拟 SQLite 变量上限（常见 999）
            if (Array.isArray(columns) && Array.isArray(values)) {
              const vars = columns.length * values.length
              if (vars > 999) {
                throw new Error('too many SQL variables')
              }
            }
            return true
          }
          case 'scripts.return.Success':
            return { ok: true, data: args[0], message: args[1] }
          case 'scripts.return.Error':
            return { ok: false, code: args[1], message: args[2] }
          default:
            if (name.startsWith('models.')) return []
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadInventoryTaskModule(stubs)
    const ret = sandbox.createTask({
      taskName: '盘点-一级库',
      operatingRoomIDs: [1],
    })

    expect(ret.ok).toBe(true)
    expect(state.insertCalls.length).toBeGreaterThan(1)
    state.insertCalls.forEach(({ columns, values }) => {
      expect(columns.length * values.length).toBeLessThanOrEqual(999)
    })
  })

  test('createTask allows selecting >20 locations (and chunks locations.Get / operatingRoomNames)', () => {
    const state: AnyObj = {
      locationGetCalls: [] as any[],
    }

    const operatingRoomIDs = Array.from({ length: 950 }, (_, i) => i + 1)

    const stubs: AnyObj = {
      Process: (name: string, ...args: any[]) => {
        switch (name) {
          case 'utils.env.Get':
            return 'sqlite3'
          case 'models.hv3.stock.inventory_task.Get':
            return []
          case 'models.hv3.stock.locations.Get': {
            const payload = args[0] as AnyObj
            state.locationGetCalls.push(payload)
            const ids: any[] = payload?.wheres?.[0]?.value || []
            return (ids || []).map((id) => ({ id: String(id), name: `地点${id}` }))
          }
          case 'models.hv3.stock.inventory.Get':
            return []
          case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
            return '2025-12-18 00:00:00'
          case 'models.hv3.stock.inventory_task.Create':
            return true
          case 'models.hv3.stock.inventory_task.UpdateWhere':
            return true
          case 'scripts.return.Success':
            return { ok: true, data: args[0], message: args[1] }
          case 'scripts.return.Error':
            return { ok: false, code: args[1], message: args[2] }
          default:
            if (name.startsWith('models.')) return []
            throw new Error('Unexpected Process: ' + name)
        }
      },
      log: { Info: () => {}, Error: () => {} },
    }

    const sandbox = loadInventoryTaskModule(stubs)
    const ret = sandbox.createTask({
      taskName: '盘点-全选地点',
      operatingRoomIDs,
    })

    expect(ret.ok).toBe(true)
    expect(state.locationGetCalls.length).toBeGreaterThan(1)
    state.locationGetCalls.forEach((call) => {
      const ids: any[] = call?.wheres?.[0]?.value || []
      expect(ids.length).toBeLessThanOrEqual(900)
    })

    expect(String(ret.data.operatingRoomNames || '').length).toBeLessThanOrEqual(1000)
    expect(ret.data.operatingRoomIDs.length).toBe(950)
  })
})
