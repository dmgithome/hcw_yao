const { readFileSync } = require('fs')
const vm = require('vm')

function loadStockModule(stubs = {}) {
  const code = readFileSync('yao-amis-admin-new-main/yao-amis-admin-new/scripts/hv3/stock/stock.js', 'utf8')
  const sandbox = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'stock.js' })
  return sandbox
}

function testCreateTakeAndReturn409() {
  const calls = []
  const stubs = {
    Process: (name, ...args) => {
      calls.push([name, ...args])
      switch (name) {
        case 'models.admin.user.Get':
          return [{ id: 1, name: '管理员' }]
        case 'models.hv3.cabinet.cabinet.Get':
          return [{ id: 1, macAddress: 'CAB-001' }]
        case 'models.hv3.stock.inventory.Get': {
          const rfids = (args?.[0]?.wheres?.find(w => w.column === 'rfid')?.value) || []
          return rfids.map(rfid => ({ rfid, current_location_id: '999' }))
        }
        case 'scripts.hv3.utils.time.testCurrentTimeInTimezone':
          return '2025-11-10 02:16:00'
        case 'scripts.return.RError': {
          const [data, code, message] = args
          return { status: code, message, data }
        }
        case 'scripts.return.Success':
          return { status: 200, data: args?.[0] }
        default:
          // 未用到的调用返回空
          if (name && name.startsWith('models.')) return []
          return null
      }
    },
    log: { Info: () => {}, Error: () => {}, Warn: () => {} }
  }

  const s = loadStockModule(stubs)
  const res = s.createTakeAndReturnLog({
    userID: 1,
    cabinetID: 1,
    openDoorTime: '2025-11-10 02:15:00',
    closeDoorTime: '2025-11-10 02:16:00',
    from_location_id: '1',
    to_location_id: '2',
    takeList: [{ rfid: 'RFID1' }, { rfid: 'RFID2' }],
    returnList: []
  })

  if (!res || res.status !== 409) {
    throw new Error('期望返回409，但得到: ' + JSON.stringify(res))
  }
  if (!res.data || !Array.isArray(res.data.rfids) || res.data.rfids.length !== 2) {
    throw new Error('期望data.rfids返回全量RFID，但得到: ' + JSON.stringify(res))
  }
  return 'OK'
}

if (require.main === module) {
  try {
    const out = testCreateTakeAndReturn409()
    console.log('take_return_409.vm.spec.js:', out)
    process.exit(0)
  } catch (e) {
    console.error('take_return_409.vm.spec.js: FAIL =>', e.message)
    process.exit(1)
  }
}

module.exports = { testCreateTakeAndReturn409 }

