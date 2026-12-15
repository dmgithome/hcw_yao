// PDA 耗材移库脚本
// 对应 API: apis/hv3/transfer.http.yao -> scripts.hv3.stock.transfer.*

type PreviewByRfidPayload = {
  rfid?: string;
  to_location_id?: string | number;
  current_transfer_from_location_id?: string | number | null;
};

type PreviewByBarcodePayload = {
  barcode?: string;
  to_location_id?: string | number;
  current_transfer_from_location_id?: string | number | null;
};

type SubmitFromPdaPayload = {
  request_id?: string;
  to_location_id?: string | number;
  rfid_list?: string[];
  reason?: string;
  operator_id?: number | string;
  device_id?: string;
  wait_ms?: number;
};

/** 校验并获取启用中的中心库地点 */
function assertCenterLocation(locationId: any) {
  const id = Number(locationId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error('地点ID非法');
  }
  const row = Process('models.hv3.stock.locations.Find', id, {
    select: ['id', 'name', 'type', 'is_active']
  });
  if (!row) {
    throw new Error('地点不存在');
  }
  if (row.is_active === false) {
    throw new Error('地点未启用');
  }
  if (row.type !== 'center') {
    throw new Error('仅支持中心库之间移库');
  }
  return row;
}

/** 根据 RFID 获取库存记录 */
function getInventoryByRfid(rfid: string) {
  if (!rfid) return null;
  const rows = Process('models.hv3.stock.inventory.Get', {
    wheres: [{ column: 'rfid', value: rfid }],
    limit: 1
  }) as any[];
  return rows && rows.length > 0 ? rows[0] : null;
}

/** 预览返回结构规范化 */
function buildPreviewData(inv: any, locationName: string) {
  return {
    dictionary_id: inv.dictionaryID,
    code: inv.code,
    name: inv.name,
    spec: inv.spec,
    batch: inv.batch,
    manufacturer: inv.manufacturer,
    brand: inv.brand,
    unit: inv.unit,
    status: inv.status,
    current_location_id: String(inv.current_location_id || ''),
    current_location_name: locationName || ''
  };
}

/** RFID 扫描预览 */
export function previewByRfid(payload: PreviewByRfidPayload) {
  try {
    const { rfid, to_location_id, current_transfer_from_location_id } = payload || {};

    if (!rfid) {
      return Process('scripts.return.Error', null, 400, 'rfid 不能为空');
    }
    if (!to_location_id && to_location_id !== 0) {
      return Process('scripts.return.Error', null, 400, 'to_location_id 不能为空');
    }

    const inv = getInventoryByRfid(String(rfid));
    if (!inv) {
      return Process(
        'scripts.return.Error',
        null,
        400,
        '当前耗材不在库存，无法移库'
      );
    }

    // 仅允许在库状态
    if (inv.status !== 'inStock') {
      return Process(
        'scripts.return.Error',
        null,
        400,
        '当前耗材不在在库状态，无法移库'
      );
    }

    // 校验源地点为中心库
    const fromLocId = inv.current_location_id;
    if (!fromLocId && fromLocId !== 0) {
      return Process(
        'scripts.return.Error',
        null,
        400,
        '当前库存未绑定地点，无法移库'
      );
    }
    const fromLoc = assertCenterLocation(fromLocId);

    // 统一源中心库：若前端已传 current_transfer_from_location_id，则必须一致
    if (
      current_transfer_from_location_id !== undefined &&
      current_transfer_from_location_id !== null &&
      String(current_transfer_from_location_id) !== String(fromLocId)
    ) {
      return Process(
        'scripts.return.Error',
        400,
        '本单源中心库与该耗材所在中心库不一致，请单独建单'
      );
    }

    // 校验目标地点为中心库，且不得与源地点相同
    const toLoc = assertCenterLocation(to_location_id);
    if (String(toLoc.id) === String(fromLocId)) {
      return Process(
        'scripts.return.Error',
        400,
        '源地点与目标地点相同，无需移库'
      );
    }

    const data = buildPreviewData(inv, fromLoc.name);
    return Process('scripts.return.Success', data, '预览成功');
  } catch (e: any) {
    log.Error('%v', 'previewByRfid 异常:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

/** 条码扫描预览：当前版本将条码视为 RFID 处理 */
export function previewByBarcode(payload: PreviewByBarcodePayload) {
  try {
    const { barcode, to_location_id, current_transfer_from_location_id } = payload || {};
    if (!barcode) {
      return Process('scripts.return.Error', null, 400, 'barcode 不能为空');
    }
    return previewByRfid({
      rfid: String(barcode),
      to_location_id,
      current_transfer_from_location_id
    } as PreviewByRfidPayload);
  } catch (e: any) {
    log.Error('%v', 'previewByBarcode 异常:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

export function submitFromPda(payload: SubmitFromPdaPayload) {
  return Process("scripts.hv3.stock.pda_operation.submit", "transfer", payload);
}

export function prepareSubmission(payload: SubmitFromPdaPayload) {
  try {
    const { to_location_id, rfid_list, reason, operator_id, device_id } = payload || {};

    if (!Array.isArray(rfid_list) || rfid_list.length === 0) {
      return Process('scripts.return.Error', null, 400, 'rfid_list 不能为空');
    }
    if (!to_location_id && to_location_id !== 0) {
      return Process('scripts.return.Error', null, 400, 'to_location_id 不能为空');
    }

    // 仅校验目标地点为启用中心库
    const toLoc = Process('models.hv3.stock.locations.Get', {
      select: ['id', 'type', 'is_active'],
      wheres: [{ column: 'id', value: Number(to_location_id) }],
      limit: 1
    })[0];
    if (!toLoc || toLoc.type !== 'center' || toLoc.is_active === false)
      return { status: 400, message: '目标地点必须为启用的中心库', data: null };

    // 去重后的 RFID 列表
    const rfids = Array.from(
      new Set((rfid_list || []).map((r) => String(r || '').trim()).filter((r) => r.length > 0))
    );
    if (rfids.length !== rfid_list.length || rfids.length === 0) {
      return Process('scripts.return.Error', null, 400, 'rfid_list 中无有效 RFID');
    }

    // 批量查询库存（仅作为校验阶段，不在此处做任何写操作）
    const inventoryRows: any[] = [];
    for (let offset = 0; offset < rfids.length; offset += 200) {
      const chunk = rfids.slice(offset, offset + 200);
      inventoryRows.push(
        ...Process('models.hv3.stock.inventory.Get', {
          wheres: [{ column: 'rfid', value: chunk, op: 'in' }],
          limit: chunk.length
        })
      );
    }
    const invMap: Record<string, any> = {};
    inventoryRows.forEach((row) => {
      if (row?.rfid) {
        invMap[String(row.rfid)] = row;
      }
    });

    // 先对整批耗材执行纯校验：任何一条不通过，则整批失败，不做任何写入
    const failedItems: { rfid: string; reason: string }[] = [];
    const validItems: any[] = [];
    const activeCenters = new Map<number, boolean>();

    rfids.forEach((rfid) => {
      const inv = invMap[rfid];
      if (!inv) {
        failedItems.push({ rfid, reason: '未找到对应库存记录' });
        return;
      }
      if (inv.status !== 'inStock') {
        failedItems.push({ rfid, reason: '当前耗材不在在库状态，无法移库' });
        return;
      }
      const fromId = inv.current_location_id;
      if (fromId === undefined || fromId === null) {
        failedItems.push({ rfid, reason: '当前库存未绑定地点，无法移库' });
        return;
      }
      // 校验源地点为启用中心库
      if (!activeCenters.has(fromId)) {
        const source = Process('models.hv3.stock.locations.Get', {
          select: ['id', 'type', 'is_active'],
          wheres: [{ column: 'id', value: fromId }],
          limit: 1
        })[0];
        activeCenters.set(
          fromId,
          !!source && source.type === 'center' && source.is_active !== false
        );
      }
      if (!activeCenters.get(fromId)) {
        failedItems.push({ rfid, reason: '当前库存所在地点不是中心库，无法移库' });
        return;
      }
      // 源地点与目标地点相同，无需移库
      if (String(fromId) === String(toLoc.id)) {
        failedItems.push({ rfid, reason: '源地点与目标地点相同，无需移库' });
        return;
      }
      validItems.push(inv);
    });

    if (failedItems.length > 0 || validItems.length === 0) {
      return {
        status: 400,
        message: failedItems.map((it) => it.rfid + '：' + it.reason).join('，'),
        data: { failed: failedItems }
      };
    }

    const changes: any = { updates: [], transferHeaders: [], transferItems: [], movements: [] };
    const groups = new Map<string, string>();
    validItems.forEach((inv) => {
      const from = Number(inv.current_location_id);
      const key = String(from);
      if (!groups.has(key)) {
        const orderNo = 'TR' + payload.request_id + '-' + groups.size;
        groups.set(key, orderNo);
        changes.transferHeaders.push({
          orderNo,
          from_location_id: from,
          to_location_id: toLoc.id,
          reason: reason || '',
          source_type: 'pda_manual',
          status: 'applied',
          created_by: Number(operator_id) || null,
          device_id: device_id || null
        });
      }
      const orderNo = groups.get(key);
      changes.updates.push({
        id: inv.id,
        rfid: inv.rfid,
        oldStatus: inv.status,
        oldLocation: from,
        status: inv.status,
        location: toLoc.id,
        room: inv.operatingRoomID
      });
      changes.transferItems.push({ ...inv, orderNo });
      changes.movements.push({
        rfid: inv.rfid,
        operation_type: 'Transfer',
        status_from: inv.status,
        status_to: inv.status,
        location_from_id: from,
        location_to_id: toLoc.id,
        operator_id: Number(operator_id) || null,
        device_id: device_id || null,
        log_source_id: 'transfer_pda&' + orderNo + '&' + inv.rfid
      });
    });
    return {
      changes,
      receipt: {
        status: 200,
        message: '移库执行完成',
        data: {
          transfer_order_ids: Array.from(groups.values()),
          order_count: groups.size,
          success_count: validItems.length
        }
      }
    };
  } catch (error: any) {
    return { status: 500, message: error.message, data: null };
  }
}

/** 移库记录列表（简易版） */
export function list(query: any) {
  try {
    const page = Math.max(1, parseInt(query?.page || '1', 10));
    const pagesize = Math.min(1000, parseInt(query?.pagesize || '10', 10));

    const wheres: any[] = [];
    if (query?.fromLocationId) {
      wheres.push({
        column: 'from_location_id',
        value: Number(query.fromLocationId)
      });
    }
    if (query?.toLocationId) {
      wheres.push({
        column: 'to_location_id',
        value: Number(query.toLocationId)
      });
    }
    if (query?.fromDate) {
      wheres.push({
        column: 'created_at',
        op: 'gt',
        value: `${query.fromDate} 00:00:00`
      });
    }
    if (query?.toDate) {
      wheres.push({
        column: 'created_at',
        op: 'lt',
        value: `${query.toDate} 23:59:59`
      });
    }

    const q = {
      wheres,
      orders: [{ column: 'id', option: 'desc' }]
    };
    const pageData = Process('models.hv3.stock.transfer_order.Paginate', q, page, pagesize);
    return Process('scripts.return.Success', pageData, '查询成功');
  } catch (e: any) {
    log.Error('%v', 'transfer.list 异常:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

/** 移库明细查询 */
export function detail(query: any) {
  try {

    const orderNo=query?.order_no || query?.orderNo;
    const id=Number(query?.id || query?.order_id);
    if (!orderNo && !Number.isSafeInteger(id)) return Process('scripts.return.Error',null,400,'缺少移库单号或内部编号');
    const wheres:any[]=[];
    if(orderNo) wheres.push({column:'orderNo',value:String(orderNo)});
    if(query?.id || query?.order_id) {
      if(!Number.isSafeInteger(id)||id<1) return Process('scripts.return.Error',null,400,'移库内部编号无效');
      wheres.push({column:'id',value:id});
    }
    const orders=Process('models.hv3.stock.transfer_order.Get',{wheres,limit:2}) as any[];
    if(orders && orders.length>1) return Process('scripts.return.RError',{requiresReview:true},409,'同号移库单有多张，请指定内部编号');
    if (!orders || orders.length === 0) {
      return Process('scripts.return.Error', null, 404, '移库单不存在');
    }
    const order = orders[0];

    // 查询地点名称
    let fromLocationName = '';
    let toLocationName = '';
    if (order.from_location_id) {
      const fromLoc = Process('models.hv3.stock.locations.Find', order.from_location_id, { select: ['id', 'name'] });
      if (fromLoc) fromLocationName = fromLoc.name || '';
    }
    if (order.to_location_id) {
      const toLoc = Process('models.hv3.stock.locations.Find', order.to_location_id, { select: ['id', 'name'] });
      if (toLoc) toLocationName = toLoc.name || '';
    }

    // 查询操作人名称
    let createdByName = '';
    if (order.created_by) {
      const user = Process('models.admin.user.Find', order.created_by, { select: ['id', 'name'] });
      if (user) createdByName = user.name || '';
    }

    // 查询明细
    const items = Process('models.hv3.stock.transfer_order_item.Get', {
      limit: 100000,
      wheres: [{ column: 'transfer_order_id', value: order.id }],
      orders: [{ column: 'id', option: 'asc' }]
    }) as any[];

    const result = {
      ...order,
      from_location_name: fromLocationName,
      to_location_name: toLocationName,
      created_by_name: createdByName,
      items: items || []
    };

    return Process('scripts.return.Success', result, '查询成功');
  } catch (e: any) {
    log.Error('%v', 'transfer.detail 异常:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}
