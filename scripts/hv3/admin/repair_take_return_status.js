// 为历史的取用/归还 movement 补写 status_from/status_to 字段
// 规则：
//  - Take:   from inStock -> taken
//  - Return: from taken   -> inStock
// 幂等：仅修复 status_from 或 status_to 为 NULL 的记录
// 使用：
//   yao run scripts.hv3.admin.repair_take_return_status.Fix

function Fix() {
  try {
    const takeRowsAll = Process('models.hv3.stock.stock_movement.Get', {
      select: ['id','status_from','status_to'],
      wheres: [{ column: 'operation_type', value: 'Take' }]
    }) || []
    const returnRowsAll = Process('models.hv3.stock.stock_movement.Get', {
      select: ['id','status_from','status_to'],
      wheres: [{ column: 'operation_type', value: 'ReturnUnused' }]
    }) || []

    const takeRows = takeRowsAll.filter(r => !r.status_from || !r.status_to)
    const returnRows = returnRowsAll.filter(r => !r.status_from || !r.status_to)

    let fixed = 0
    for (const r of takeRows) {
      Process('models.hv3.stock.stock_movement.Update', r.id, { status_from: 'inStock', status_to: 'taken' })
      fixed++
    }
    for (const r of returnRows) {
      Process('models.hv3.stock.stock_movement.Update', r.id, { status_from: 'taken', status_to: 'inStock' })
      fixed++
    }
    return Process('scripts.return.Success', { fixed, take: takeRows.length, returned: returnRows.length }, 'Repair take/return status done')
  } catch (e) {
    log.Error('%v', 'repair_take_return_status: ' + e.message)
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`)
  }
}
