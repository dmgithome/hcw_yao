const fs = require('fs')
const vm = require('vm')
const path = require('path')

function loadConsumeModule(stubs) {
  const codePath = path.join(__dirname, '..', '..', 'scripts/hv3/schedules/consume.js')
  const code = fs.readFileSync(codePath, 'utf8')
  const sandbox = { console, ...stubs }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'consume.js' })
  return sandbox
}

async function main() {
  const updates = []
  const movements = []
  const logs = [
    { RFID: 'RF1', rfid: 'RF1', TYPE: 0, type: 0, eventTime: '2025-11-06 09:30:00' }, // 消耗
    { RFID: 'RF2', rfid: 'RF2', TYPE: 1, type: 1, eventTime: '2025-11-06 09:40:00' }  // 消耗退回
  ]
  const inventories = [
    { id: 10, rfid: 'RF1', current_location_id: 'loc_or_1', status: 'inStock' },
    { id: 11, rfid: 'RF2', current_location_id: 'loc_or_1', status: 'consumed' }
  ]

  const stubs = {
    Process: (name, ...args) => {
      switch (name) {
        case 'models.hv3.setting.system.Get': return [{ consumeRecord: 1 }]
        case 'models.hv3.setting.sysconfig.Get': return [{ id: 1, value: '2025-11-06 08:00:00' }]
        case 'scripts.hv3.interface.getSpdUrlByName': return [0, true, '']
        case 'scripts.hv3.connect_db.db.getConsumableLog': return logs
        case 'models.hv3.log.consumable_log.Get': return []
        case 'models.hv3.stock.inventory.Get': return inventories
        case 'models.hv3.stock.inventory.Update': updates.push({ id: args[0], patch: args[1] }); return true
        case 'models.hv3.stock.stock_movement.Create': movements.push(args[0]); return true
        case 'scripts.hv3.utils.time.testCurrentTimeInTimezone': return '2025-11-06 10:00:00'
        case 'scripts.hv3.tx.tx.RunInTx': {
          const [fn, payload] = args; return sandbox.TxApply(payload)
        }
        case 'models.hv3.log.consumable_log.insert': return true
        default:
          if (name.startsWith('models.')) return []
          return true
      }
    },
    log: { Info: () => {}, Error: () => {} }
  }

  const sandbox = loadConsumeModule(stubs)
  sandbox.Get()
  const result = { updates, movements }
  console.log('RESULT ' + JSON.stringify(result))
}

main().catch(e => { console.error(e); process.exit(1) })
