function list() {
  try {
    const items = Process('models.hv3.stock.locations.Get', {
      select: ['id','name','type','is_active'],
      wheres: [{ column: 'is_active', value: true }],
      limit: 10000
    })
    return Process('scripts.return.Success', { items }, '查询成功')
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message)
  }
}

function create(payload) {
  try {
    if (!payload?.id || !payload?.name) throw new Error('id/name 不能为空')
    Process('models.hv3.stock.locations.Create', payload)
    return Process('scripts.return.Success', null, '创建成功')
  } catch (e) { return Process('scripts.return.Error', null, 500, e.message) }
}

function update(payload) {
  try {
    if (!payload?.id) throw new Error('id 不能为空')
    Process('models.hv3.stock.locations.save', payload)
    return Process('scripts.return.Success', null, '更新成功')
  } catch (e) { return Process('scripts.return.Error', null, 500, e.message) }
}

function setStatus(id, is_active) {
  try {
    if (!id) throw new Error('id 不能为空')
    Process('models.hv3.stock.locations.Update', id, { is_active: !!is_active })
    return Process('scripts.return.Success', null, '状态更新成功')
  } catch (e) { return Process('scripts.return.Error', null, 500, e.message) }
}

