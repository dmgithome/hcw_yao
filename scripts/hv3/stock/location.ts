// 地点管理脚本（TS 版本）
// 对应 API: apis/hv3/location.http.yao -> scripts.hv3.stock.location.*

/**
 * 地点列表
 * query: { keyword?: string; is_active?: 0|1|'0'|'1' }
 */
export function list(query?: any) {
  try {
    const wheres: any[] = [];
    if (query && query.keyword) {
      const kw = `%${query.keyword}%`;
      wheres.push({ column: 'name', op: 'like', value: kw, connective: 'or' });
      wheres.push({ column: 'description', op: 'like', value: kw, connective: 'or' });
    }
    // is_active: 0=停用, 1=启用, 不传或其他值=全部
    if (query?.is_active === 1 || query?.is_active === '1') {
      wheres.push({ column: 'is_active', value: true });
    } else if (query?.is_active === 0 || query?.is_active === '0') {
      wheres.push({ column: 'is_active', value: false });
    }
    // 不传 is_active 时返回全部数据
    const items = Process('models.hv3.stock.locations.Get', {
      select: ['id', 'name', 'type', 'is_active', 'is_default_inbound_return', 'description', 'created_at'],
      wheres,
      orders: [{ column: 'created_at', option: 'desc' }],
      limit: 10000
    });
    return Process('scripts.return.Success', { items }, '查询成功');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

// 统一约定：
// locations.type 仅允许两种取值：
//  - 'center'：一级中心库
//  - 'room'  ：二级仓库 / 术间

/** 新建地点 */
export function create(payload: any) {
  try {
    if (!payload?.name) throw new Error('name 不能为空');
    if (!payload?.type) throw new Error('type 不能为空');
    if (payload.type !== 'center' && payload.type !== 'room') {
      throw new Error("type 非法，只允许 'center' 或 'room'");
    }
    const row = Object.assign(
      {
        is_active: payload.is_active === undefined ? true : !!payload.is_active
      },
      payload
    );
    Process('models.hv3.stock.locations.Create', row);
    return Process('scripts.return.Success', null, '创建成功');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

/** 更新地点 */
export function update(payload: any) {
  try {
    if (!payload?.id) throw new Error('id 不能为空');
    const data: any = {};
    if (payload.name !== undefined) data.name = payload.name;
    if (payload.type !== undefined) {
      if (!payload.type) {
        throw new Error('type 不能为空');
      }
      if (payload.type !== 'center' && payload.type !== 'room') {
        throw new Error("type 非法，只允许 'center' 或 'room'");
      }
      data.type = payload.type;
    }
    if (payload.is_active !== undefined) data.is_active = !!payload.is_active;
    if (payload.description !== undefined) data.description = payload.description;
    Process('models.hv3.stock.locations.Update', payload.id, data);
    return Process('scripts.return.Success', null, '更新成功');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

/** 启停地点 */
export function setStatus(id: any, is_active: any) {
  try {
    if (!id) throw new Error('id 不能为空');
    Process('models.hv3.stock.locations.Update', id, { is_active: !!is_active });
    return Process('scripts.return.Success', null, '状态更新成功');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

/**
 * 设置全局唯一的默认入库/归还地点
 * payload: { location_id: string|number, enabled: boolean }
 */
export function setDefault(payload: any) {
  try {
    const id = payload?.location_id;
    const enabled = !!payload?.enabled;
    if (!id && id !== 0) throw new Error('location_id 不能为空');
    const row = Process('models.hv3.stock.locations.Find', id, { select: ['id', 'is_active', 'type'] });
    if (!row) throw new Error('地点不存在');
    if (enabled && row.is_active === false) throw new Error('请先启用该地点');
    if (enabled && row.type !== 'center') throw new Error('默认入库/归还地点必须为中心库(center)');

    if (enabled) {
      // 全局唯一：仅对启用地点清零，避免误动停用历史数据
      Process(
        'models.hv3.stock.locations.UpdateWhere',
        { wheres: [{ column: 'is_active', value: true }] },
        { is_default_inbound_return: false }
      );
      Process('models.hv3.stock.locations.Update', id, { is_default_inbound_return: true });
    } else {
      Process('models.hv3.stock.locations.Update', id, { is_default_inbound_return: false });
    }
    return Process('scripts.return.Success', null, '默认地点已更新');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

/** 获取当前默认入库/归还地点（若无则返回 null） */
export function getDefault() {
  try {
    const items = Process('models.hv3.stock.locations.Get', {
      select: ['id', 'name'],
      wheres: [
        { column: 'is_default_inbound_return', value: true },
        { column: 'is_active', value: true }
      ],
      limit: 1
    });
    const item = items && items.length > 0 ? items[0] : null;
    return Process('scripts.return.Success', item, '查询成功');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}

// 地点种子数据：用于初始化基础地点
export function seed() {
  try {
    const seeds = [
      { id: 'loc_cab_main', name: '中心库(主)', type: 'center', is_active: true },
      { id: 'loc_or_1', name: '手术间01', type: 'room', is_active: true },
      { id: 'loc_or_2', name: '手术间02', type: 'room', is_active: true }
    ];

    seeds.forEach(s => {
      const exists = Process('models.hv3.stock.locations.Get', {
        wheres: [{ column: 'id', value: s.id }],
        limit: 1
      })[0];
      if (!exists) Process('models.hv3.stock.locations.Create', s);
    });

    return Process('scripts.return.Success', { count: seeds.length }, 'Seed 完成');
  } catch (e) {
    return Process('scripts.return.Error', null, 500, e.message);
  }
}
