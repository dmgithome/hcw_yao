function seed() {
  try {
    const seeds = [
      { id: 'loc_cab_main', name: '中心库(主)', type: 'Cabinet', is_active: true },
      { id: 'loc_or_1', name: '手术间01', type: 'OperatingRoom', is_active: true },
      { id: 'loc_or_2', name: '手术间02', type: 'OperatingRoom', is_active: true },
      { id: 'loc_sup_main', name: '主供应商', type: 'Supplier', is_active: true }
    ]
    seeds.forEach(s => {
      const exists = Process('models.hv3.stock.locations.Get', { wheres: [{ column: 'id', value: s.id }], limit: 1 })[0]
      if (!exists) Process('models.hv3.stock.locations.Create', s)
    })
    return Process('scripts.return.Success', { count: seeds.length }, 'Seed 完成')
  } catch (e) { return Process('scripts.return.Error', null, 500, e.message) }
}

