function list(query) {
  try {
    const wheres = []
    if (query && query.keyword) {
      const kw = `%${query.keyword}%`
      wheres.push({ column: 'name', op: 'like', value: kw, connective: 'or' })
      wheres.push({ column: 'description', op: 'like', value: kw, connective: 'or' })
    }
    if (query && (query.is_active === 0 || query.is_active === 1 || query.is_active === '0' || query.is_active === '1')) {
      wheres.push({ column: 'is_active', value: Number(query.is_active) === 1 })
    } else {
      // 默认仅返回启用项（兼容旧前端选择器），管理页可显式传 is_active
      wheres.push({ column: 'is_active', value: true })
    }
    const items = Process('models.hv3.stock.locations.Get', {
      select: ['id','name','type','is_active','description','created_at'],
      wheres,
      orders: [{ column: 'created_at', option: 'desc' }],
      limit: 10000
    })
    return Process('scripts.return.Success', { items }, '查询成功')
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message)
  }
}

function create(payload) {
  try {
    if (!payload?.name) throw new Error('name 不能为空')
    const row = Object.assign({
      id: Process('utils.str.UUID'),
      is_active: payload.is_active === undefined ? true : !!payload.is_active
    }, payload)
    Process('models.hv3.stock.locations.Create', row)
    return Process('scripts.return.Success', null, '创建成功')
  } catch (e) { return Process('scripts.return.Error', null, 500, e.message) }
}

function update(payload) {
  try {
    if (!payload?.id) throw new Error('id 不能为空')
    // 仅更新被提交的字段
    const data = {}
    if (payload.name !== undefined) data.name = payload.name
    if (payload.type !== undefined) data.type = payload.type
    if (payload.is_active !== undefined) data.is_active = !!payload.is_active
    if (payload.description !== undefined) data.description = payload.description
    Process('models.hv3.stock.locations.Update', payload.id, data)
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
