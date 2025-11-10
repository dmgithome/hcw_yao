const { readFileSync } = require('fs')
const vm = require('vm')

function loadStockModule(stubs = {}) {
  const code = readFileSync('yao-amis-admin-new-main/yao-amis-admin-new/scripts/hv3/stock/stock.js', 'utf8')
  const sandbox = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'stock.js' })
  return sandbox
}

function testGetStockFields() {
  const stubs = {
    Process: (name, ...args) => {
      switch (name) {
        case 'models.hv3.stock.inventory.Get':
          // 返回3条样本，两个同code、不同rfid
          return [
            { id: 1, rfid: 'R1', code: 'C1', name: 'N1', batch: 'B1', cabinetID: 10, current_location_id: 'L10', status: 'inStock', expiryStatus: 'normal' },
            { id: 2, rfid: 'R2', code: 'C1', name: 'N1', batch: 'B1', cabinetID: 10, current_location_id: 'L10', status: 'inStock', expiryStatus: 'normal' },
            { id: 3, rfid: 'R3', code: 'C2', name: 'N2', batch: 'B2', cabinetID: 11, current_location_id: 'L11', status: 'inStock', expiryStatus: 'normal' }
          ]
        case 'scripts.return.Success':
          return { status: 200, data: args[0] }
        default:
          if (name && name.startsWith('models.')) return []
          return null
      }
    },
    log: { Info: () => {}, Error: () => {} }
  }
  const s = loadStockModule(stubs)
  const res = s.getStock({
    searchType: 'code',
    page: 1,
    pagesize: 10,
    orderbyName: ['code'],
    orderbyDirection: [0]
  })
  if (!res || res.status !== 200) throw new Error('getStock 未返回成功: ' + JSON.stringify(res))
  const items = res.data?.items || []
  if (!items.length) throw new Error('getStock 返回为空')
  const sample = items[0]
  if (!('current_location_id' in sample) || !('status' in sample)) {
    throw new Error('期望每项包含 current_location_id 与 status 字段: ' + JSON.stringify(sample))
  }
  return 'OK'
}

if (require.main === module) {
  try {
    const out = testGetStockFields()
    console.log('get_stock_fields.vm.spec.js:', out)
    process.exit(0)
  } catch (e) {
    console.error('get_stock_fields.vm.spec.js: FAIL =>', e.message)
    process.exit(1)
  }
}

module.exports = { testGetStockFields }

