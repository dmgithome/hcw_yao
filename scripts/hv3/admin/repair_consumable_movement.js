// Repair missing inventory status updates and stock_movement rows
// for consumableLog records that were inserted with wrong type values (e.g. 0 stored as '').
// Usage:
//   yao run scripts.hv3.admin.repair_consumable_movement.RepairMissing
//   yao run scripts.hv3.admin.repair_consumable_movement.RepairMissing 1000   # optional max rows

function RepairMissing(max) {
  const maxRows = Number(max) > 0 ? Number(max) : 5000;
  let fixed = 0, skipped = 0, errors = 0;

  try {
    // 读取所有消耗日志（按时间倒序，限制上限防止误操作读取过多）
    const rows = Process('models.hv3.log.consumable_log.Get', {
      select: ['id','rfid','type','creat_time'],
      orders: [{ column: 'id', option: 'desc' }],
      limit: maxRows
    }) || [];

    for (const r of rows) {
      const src = `consumable_log&${r.id}`;
      const existed = Process('models.hv3.stock.stock_movement.Get', { wheres: [{ column: 'log_source_id', value: src }], limit: 1 })[0];
      if (existed) { skipped++; continue; }

      const inv = Process('models.hv3.stock.inventory.Get', { wheres: [{ column: 'rfid', value: r.rfid }], limit: 1 })[0];
      if (!inv) { skipped++; continue; }
      const loc = inv.current_location_id || inv.operatingRoomID || inv.cabinetID || null;
      const ts = (r.creat_time || '').toString().replace('T',' ').replace(/Z|([+\-]\d{2}:\d{2})$/,'').substring(0,19);
      const t = (r.type === '' || r.type === null || r.type === undefined) ? 0 : Number(r.type);

      if (t === 0) {
        if (inv.status && !(inv.status === 'inStock' || inv.status === 'taken' || inv.status === 'usedReturn')) { skipped++; continue; }
        const prev = inv.status || 'inStock';
        Process('models.hv3.stock.inventory.Update', inv.id, { status: 'consumed' });
        Process('models.hv3.stock.stock_movement.Create', {
          rfid: r.rfid,
          operation_type: 'Consume',
          status_from: prev,
          status_to: 'consumed',
          location_from_id: loc ? String(loc) : null,
          location_to_id: loc ? String(loc) : null,
          device_id: null,
          operator_id: null,
          log_source_id: src,
          created_at: ts
        });
        fixed++;
      } else if (t === 1) {
        if (inv.status && inv.status !== 'consumed') { skipped++; continue; }
        Process('models.hv3.stock.inventory.Update', inv.id, { status: 'usedReturn' });
        Process('models.hv3.stock.stock_movement.Create', {
          rfid: r.rfid,
          operation_type: 'ReturnUsed',
          status_from: 'consumed',
          status_to: 'usedReturn',
          location_from_id: loc ? String(loc) : null,
          location_to_id: loc ? String(loc) : null,
          device_id: null,
          operator_id: null,
          log_source_id: src,
          created_at: ts
        });
        fixed++;
      } else {
        // 未识别的类型，跳过
        skipped++;
      }
    }

    return Process('scripts.return.Success', { fixed, skipped, scanned: (rows || []).length }, 'RepairMissing done');
  } catch (e) {
    errors++;
    log.Error('%v', 'RepairMissing failure: ' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

