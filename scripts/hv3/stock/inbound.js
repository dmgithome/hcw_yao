/**
 * 入库，取用相关操作
 * @author zlr
 */

/**
 * 有单入库字段统一补齐：
 * - 永远以后端为准，不信任前端传入的 manufacturer / brand / unit；
 * - 先按 code 使用耗材字典补齐（若命中字典，则不再走 SPD）；
 * - 仅对“字典完全不存在的 code”调用 SPD 唯一码查询兜底；
 * - SPD 查询或补齐失败时，整单失败。
 *
 * 说明：
 * - 这里只负责补齐单条入库请求中的 items 字段，不做持久化；
 * - manufacturer / brand / unit 只能来自字典或 SPD，不允许用其它兜底逻辑。
 * @param {Array} rawItems 入库明细
 * @param {number|string} bindingId SmartCabinetBinding.id，表示选中的SPD仓库
 */
function enrichInboundItemsWithDictAndSpd(rawItems, bindingId) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("请传入有效的耗材清单");
  }

  // 第一步：基础清洗 + 必填校验 + 丢弃前端传入的厂家/品牌/单位
  const cleaned = rawItems.map((item, idx) => {
    const rfid = (item.rfid || "").toString().trim();
    const code = (item.code || "").toString().trim();
    if (!rfid) {
      throw new Error(`第 ${idx + 1} 条耗材缺少 rfid`);
    }
    if (!code) {
      throw new Error(`RFID ${rfid} 缺少耗材子码 code`);
    }
    return {
      ...item,
      rfid,
      code,
      // 这三个字段只允许由字典或 SPD 补齐，前端值一律丢弃
      manufacturer: null,
      brand: null,
      unit: null,
    };
  });

  // 第二步：按 code 批量使用耗材字典补齐（字典优先，命中即视为“官方定义”）
  const uniqueCodes = Array.from(
    new Set(cleaned.map((it) => it.code).filter((c) => !!c))
  );
  const dictHitCodes = new Set();
  const dictRecords = {};

  if (uniqueCodes.length > 0) {
    try {
      const dictMap = ensureDictionaryByCodes(uniqueCodes);
      if (dictMap && typeof dictMap.forEach === "function") {
        dictMap.forEach((dict, subCode) => {
          if (dict && subCode) {
            dictHitCodes.add(subCode);
            dictRecords[subCode] = dict;
          }
        });
      }
    } catch (e) {
      log.Error("%v", "enrichInboundItemsWithDictAndSpd 按 code 查询字典失败:" + e.message);
    }
  }

  let items = cleaned.map((item) => {
    const dict = dictRecords[item.code];
    if (dict) {
      // 只要命中字典，就完全以字典为准，不再考虑 SPD 兜底
      return {
        ...item,
        name: dict.name || item.name || "",
        spec: dict.specifiacation || item.spec || "",
        unit: dict.unit || null,
        manufacturer: dict.manufacturer || null,
        brand: dict.brand || null,
        dictionaryID: dict.id || 0,
      };
    }
    return item;
  });

  // 第三步：仅对“字典完全没有记录的 code”调用 SPD 唯一码查询兜底
  const needSpdItems = items.filter((it) => !dictHitCodes.has(it.code));
  if (needSpdItems.length > 0) {
    const rfids = needSpdItems.map((it) => it.rfid);
    const rfidsStr = rfids.join(",");
    let spdRes = null;
    try {
      spdRes = Process("scripts.hv3.spd.spd.queryStock", rfidsStr, bindingId || null);
    } catch (e) {
      throw new Error("SPD 查询失败:" + e.message);
    }
    if (!spdRes || spdRes.status !== 200) {
      throw new Error((spdRes && spdRes.message) ? spdRes.message : "SPD 查询失败");
    }
    const spdItems = (spdRes.data && spdRes.data.items) || [];
    const spdMap = {};
    if (Array.isArray(spdItems)) {
      spdItems.forEach((s) => {
        if (s && s.rfid) {
          spdMap[String(s.rfid)] = s;
        }
      });
    }

    // 任意一个 RFID 未命中 SPD，则视为整单失败
    const missing = rfids.filter((r) => !spdMap[String(r)]);
    if (missing.length > 0) {
      throw new Error("SPD 未返回以下 RFID 的耗材信息: " + missing.join(","));
    }

    items = items.map((item) => {
      if (dictHitCodes.has(item.code)) {
        // 字典已命中，严格按照“字典优先”原则，不再被 SPD 覆盖
        return item;
      }
      const s = spdMap[String(item.rfid)] || {};
      return {
        ...item,
        name: s.name || item.name || "",
        spec: s.spec || item.spec || "",
        unit: s.unit || item.unit || null,
        manufacturer: s.manufacturer || item.manufacturer || null,
        brand: s.brand || item.brand || null,
      };
    });
  }

  // 第四步：最终校验——厂家和单位为必填，品牌可选
  const invalid = items.filter((it) => !it.manufacturer || !it.unit);
  if (invalid.length > 0) {
    const badRfids = invalid.map((it) => it.rfid).join(",");
    throw new Error("以下 RFID 厂家或单位缺失，已阻止入库: " + badRfids);
  }

  return items;
}

/**
 * 校验目标地点为启用的中心库（type=center）
 * @param {string|number} target_location_id
 */
function ensureCenterLocation(target_location_id) {
  const id = Number(target_location_id);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error("target_location_id 非法");
  }
  const loc = Process("models.hv3.stock.locations.Find", id, {
    select: ["id", "name", "type", "is_active"]
  });
  if (!loc) {
    throw new Error("目标地点不存在");
  }
  if (loc.is_active === false) {
    throw new Error("目标地点未启用");
  }
  if (loc.type !== "center") {
    throw new Error("目标地点必须为中心库(type=center)");
  }
  return loc;
}

// 有单入库和无单入库
/**
 * 有单入库
 * @param {object} params - 入库参数
 * @param {string} params.userID - 用户ID
 * @param {string} params.type - 入库类型，'hasOrder' 或 'noOrder'
 * @param {object[]} params.items - 入库项数组，包含 rfid、cabinetID、name、quantity、unit、price、totalPrice、remark 等字段
 * @returns {object} 操作结果
 */
function hasOrderAddStock(params) {
  try {
    const { userID, type, items, target_location_id, bindingId } = params;

    // 参数校验增强
    if (!items || !Array.isArray(items) || items.length === 0) {
      return Process("scripts.return.Error", null, 400, "请传入有效的耗材清单");
    }

    // 判断type是否为 hasOrder 或 noOrder
    if (!["hasOrder", "noOrder"].includes(type)) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "type 参数错误，应为 'hasOrder' 或 'noOrder'"
      );
    }

    // 位置必填校验
    if (!target_location_id || String(target_location_id).trim().length === 0) {
      return Process("scripts.return.Error", null, 400, "target_location_id 不能为空");
    }
    // 目标地点必须为启用的中心库
    try {
      ensureCenterLocation(target_location_id);
    } catch (e) {
      return Process("scripts.return.Error", null, 400, e.message);
    }

    // SPD仓库(bindingId)必填校验
    if (!bindingId) {
      return Process("scripts.return.Error", null, 400, "请选择SPD仓库(bindingId不能为空)");
    }

    let userName = "";
    const user = Process("models.admin.user.Get", {
      wheres: [{ column: "id", value: userID }]
    })[0];
    if (!user) {
      throw new Error("用户不存在");
    }
    userName = user.name;

    // 获取系统配置（移出循环）
    const systemConfig = Process("models.hv3.setting.business.Get", {
      select: ["onShelfInboundMethod"],
    })[0];
    if (systemConfig.onShelfInboundMethod !== type) {
      const method =
        systemConfig.onShelfInboundMethod === "hasOrder"
          ? "有单入库"
          : "无单入库";
      return Process(
        "scripts.return.Error",
        null,
        400,
        `入库方式不匹配，当前系统设置的入库方式是：${method}`
      );
    }

    // 统一字段补齐：字典优先，其次 SPD，彻底丢弃前端传入的厂家/品牌/单位兜底
    let enrichedItems = [];
    try {
      enrichedItems = enrichInboundItemsWithDictAndSpd(items, bindingId);
    } catch (e) {
      return Process("scripts.return.Error", null, 400, e.message || "入库明细补齐失败");
    }

    // 预分配数组和对象，提高性能（移到try块外面，解决作用域问题）
    let successItems = {}; // 按货柜分类的成功项
    let successList = new Array(enrichedItems.length); // 预分配数组大小
    let errorItems = [];
    let successCount = 0;

    // 批量查询库存数据，避免N次单独查询
    const allRfids = enrichedItems.map(item => item.rfid).filter(rfid => rfid);

    let existingInventoryMap = {};

    if (allRfids.length > 0) {
      let IN_BATCH_SIZE = 50000;
      try {
        IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
      } catch (e) { IN_BATCH_SIZE = 900; }
      const existingInventories = [];
      for (let i = 0; i < allRfids.length; i += IN_BATCH_SIZE) {
        const chunk = allRfids.slice(i, i + IN_BATCH_SIZE);
        const part = Process("models.hv3.stock.inventory.Get", {
          wheres: [{ column: "rfid", value: chunk, op: "in" }]
        }) || [];
        part.forEach((inv) => existingInventories.push(inv));
      }

      existingInventories.forEach(inventory => {
        existingInventoryMap[inventory.rfid] = inventory;
      });
      console.log(`批量查询库存：查询 ${allRfids.length} 个RFID，找到 ${existingInventories.length} 条现有记录`);
    }

    // 批量操作数组
    let itemsToInsert = []; // 待插入的新库存记录
    let itemsToUpdate = []; // 待更新的现有库存记录
    let pendingOrderRfids = []; // 需要更新pending_inbound_order状态的rfid列表

    // 第一阶段：数据预处理和分类（移除内层try-catch，提高性能）
    enrichedItems.forEach((item) => {
      // 🚀 关键优化：从预先批量查询的库存数据中获取，避免单独查询
      const existing = existingInventoryMap[item.rfid];

      if (existing && type === "hasOrder") {
        // 判断existing的状态是否已在库或已取用
        if (existing.status === "inStock" || existing.status === "taken") {
          errorItems.push({ item, reason: `RFID ${item.rfid} 已存在库存中` });
          return;
        }
        // 添加到待更新列表
        itemsToUpdate.push({ rfid: item.rfid });
        // 添加到待更新pending_inbound_order列表
        pendingOrderRfids.push(item.rfid);
        log.Info("%v", " 有单入库 成功》》》" + JSON.stringify(item));
        console.log("有单入库 成功》》》", item);
      } else if (existing && type === "noOrder") {
        // 无单入库：仅允许 not-in-stock（系统不存在该RFID）
        errorItems.push({ item, reason: `RFID ${item.rfid} 已存在库存，禁止无单入库` });
        return;
      } else {
        // 添加到待插入列表
        itemsToInsert.push({
          ...item,
          status: "inStock",
          current_location_id: Number(target_location_id),
          expiryStatus: "normal",
          cabinetID: Number(bindingId),  // 使用bindingId（SmartCabinetBinding.id）作为SPD仓标识
        });
        if (type === "hasOrder") {
          pendingOrderRfids.push(item.rfid);
        }
      }

      // 统一处理成功项分类（按SPD仓bindingId分组）
      if (successItems[bindingId]) {
        successItems[bindingId].list.push(item);
      } else {
        successItems[bindingId] = {
          cabinetID: Number(bindingId),
          list: [item],
        };
      }
      successList[successCount++] = item; // 使用预分配数组和计数器
    });

    // 调整成功列表的实际长度
    successList.length = successCount;

    // 第二阶段：批量数据库操作（事务内执行）
    const updateRfids = itemsToUpdate.map(item => item.rfid);
    // 使用bindingId作为SPD仓标识
    const firstCabinetID = Number(bindingId) || null;

    // 大批量场景：拆分短事务提交，避免长时间占用写锁
    const MAX_TX_ITEMS = 500;
    const successByRfid = new Map();
    successList.forEach((it) => { if (it && it.rfid) successByRfid.set(it.rfid, it); });
    const rfidsToProcess = Array.from(successByRfid.keys());

    const insertByRfid = new Map();
    itemsToInsert.forEach((it) => { if (it && it.rfid) insertByRfid.set(it.rfid, it); });
    const updateSet = new Set((updateRfids || []).filter(Boolean));
    const pendingSet = new Set((pendingOrderRfids || []).filter(Boolean));

    const committedRfidSet = new Set();

    for (let i = 0; i < rfidsToProcess.length; i += MAX_TX_ITEMS) {
      const rfidChunk = rfidsToProcess.slice(i, i + MAX_TX_ITEMS);
      const insertChunk = [];
      const updateChunk = [];
      const pendingChunk = [];

      rfidChunk.forEach((rf) => {
        if (insertByRfid.has(rf)) insertChunk.push(insertByRfid.get(rf));
        if (updateSet.has(rf)) updateChunk.push(rf);
        if (pendingSet.has(rf)) pendingChunk.push(rf);
      });

      try {
        Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.stock.inbound.TxHasOrderInbound', {
          itemsToInsert: insertChunk,
          updateRfids: updateChunk,
          pendingOrderRfids: pendingChunk,
          target_location_id: Number(target_location_id),
          userID,
          type,
          firstCabinetID
        });
        rfidChunk.forEach((rf) => committedRfidSet.add(rf));
      } catch (batchError) {
        console.error("批量操作失败:", batchError.message);
        log.Error("批量操作失败: %v", batchError.message);
        rfidChunk.forEach((rf) => {
          const item = successByRfid.get(rf);
          if (item) errorItems.push({ item, reason: `批量操作失败: ${batchError.message}` });
        });
      }
    }

    // 仅对成功提交的数据写入日志/movement（事务外）
    successList = successList.filter((it) => it && it.rfid && committedRfidSet.has(it.rfid));
    const classified = Object.values(successItems)
      .map((g) => ({
        ...g,
        list: (g.list || []).filter((it) => it && it.rfid && committedRfidSet.has(it.rfid))
      }))
      .filter((g) => Array.isArray(g.list) && g.list.length > 0);

    if (classified.length > 0) {
      try {
        _recordInboundLogs({
          classified,
          userID,
          type,
          target_location_id: Number(target_location_id)
        });
      } catch (logError) {
        log.Error('入库日志记录失败（入库已成功）: %v', logError.message);
        console.error('入库日志记录失败（入库已成功）:', logError.message);
      }
    }

    // 返回结果
    return buildResultResponse(successList.length, errorItems);
  } catch (e) {
    console.log("有单入库失败: %v | 堆栈: %v", e.message, e.stack); // 打印错误信息到控制台，方便调试
    log.Error("有单入库失败: %v | 堆栈: %v", e.message, e.stack);
    return Process("scripts.return.Error", null, 404, `异常:${e.message}`);
  }
}

// 事务封装：有单入库核心写入（仅做 inventory + pending_inbound_order 操作）
// 日志和 movement 记录已移至事务外，避免日志失败导致入库回滚
function TxHasOrderInbound(payload) {
  const {
    itemsToInsert = [],
    updateRfids = [],
    pendingOrderRfids = [],
    target_location_id,
    userID,
    type,
    firstCabinetID = null
  } = payload || {};

  // 批量插入新的库存记录
  if (Array.isArray(itemsToInsert) && itemsToInsert.length > 0) {
    const insertColumns = ['rfid', 'name', 'code', 'unit', 'number', 'price', 'spec', 'brand', 'manufacturer', 'dictionaryID', 'cabinetID', 'status', 'current_location_id', 'expiryStatus', 'batch', 'expiryDate', 'productionDate'];
    let BATCH_SIZE = 1800;
    try {
      BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', insertColumns.length, BATCH_SIZE);
    } catch (e) { }
    let totalInserted = 0;
    for (let i = 0; i < itemsToInsert.length; i += BATCH_SIZE) {
      const chunk = itemsToInsert.slice(i, i + BATCH_SIZE);
      const insertValues = chunk.map(item => [
        item.rfid || '',
        item.name || '',
        item.code || '',
        item?.unit || '',
        item?.quantity || item?.number || 1,
        item?.price || 0,
        item?.spec || '',
        item?.brand || '',
        item.manufacturer || '',
        item?.dictionaryID || 0,
        item?.cabinetID || 0,
        'inStock',
        Number(target_location_id),
        'normal',
        item?.batch || '',
        item?.expiryDate || null,
        item?.productionDate || null,
      ]);
      Process('models.hv3.stock.inventory.insert', insertColumns, insertValues);
      totalInserted += chunk.length;
      console.log(`(Tx) 批量插入第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
    }
    console.log(`(Tx) 批量插入完成：总共插入 ${totalInserted} 条库存记录`);
  }

  // 批量更新现有库存记录
  if (Array.isArray(updateRfids) && updateRfids.length > 0) {
    let IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    for (let i = 0; i < updateRfids.length; i += IN_BATCH_SIZE) {
      const chunk = updateRfids.slice(i, i + IN_BATCH_SIZE);
      Process('models.hv3.stock.inventory.updatewhere',
        {
          wheres: [{ column: 'rfid', value: chunk, op: 'in' }]
        },
        {
          status: 'inStock',
          current_location_id: Number(target_location_id)
        }
      );
    }
    console.log(`(Tx) 批量更新 ${updateRfids.length} 条库存记录成功`);
  }

  // 批量更新 pending_inbound_order 状态（仅 hasOrder）
  if (type === 'hasOrder' && Array.isArray(pendingOrderRfids) && pendingOrderRfids.length > 0) {
    let IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    for (let i = 0; i < pendingOrderRfids.length; i += IN_BATCH_SIZE) {
      const chunk = pendingOrderRfids.slice(i, i + IN_BATCH_SIZE);
      Process('models.hv3.stock.pending_inbound_order.updatewhere',
        {
          wheres: [{ column: 'rfid', value: chunk, op: 'in' }]
        },
        {
          type: 'completed',
          cabinetID: firstCabinetID
        }
      );
    }
    console.log(`(Tx) 批量更新 ${pendingOrderRfids.length} 条待入库订单状态成功`);
  }

  return true;
}

// 事务外记录入库日志和 movement（优化：movement批量写入）
function _recordInboundLogs(logData) {
  const { classified, userID, type, target_location_id } = logData;

  classified.forEach((group) => {
    const _ret = Process('scripts.hv3.log.operation.addInBoundAndReturnLog', {
      userID,
      orderType: type === 'hasOrder' ? 1 : 2,
      items: group.list,
      cabinetID: group.cabinetID,
      operationType: 'inbound'
    });
    const _map = (_ret && _ret.data && _ret.data.detailIdsByRfid) ? _ret.data.detailIdsByRfid : {};

    // 收集所有待写入的movement记录
    const movementRecords = [];
    const logSourceIds = [];

    group.list.forEach(it => {
      const _src = _map?.[it.rfid] ? `inbound_and_return_detail&${_map[it.rfid]}` : null;
      if (_src) {
        logSourceIds.push(_src);
      }
      movementRecords.push({
        rfid: it.rfid,
        log_source_id: _src
      });
    });

    // 批量查询已存在的movement记录（幂等检查）
    let existingSourceIds = new Set();
    if (logSourceIds.length > 0) {
      try {
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        const existingRecords = [];
        for (let i = 0; i < logSourceIds.length; i += IN_BATCH_SIZE) {
          const chunk = logSourceIds.slice(i, i + IN_BATCH_SIZE);
          const part = Process('models.hv3.stock.stock_movement.Get', {
            select: ['log_source_id'],
            wheres: [{ column: 'log_source_id', value: chunk, op: 'in' }]
          }) || [];
          part.forEach((r) => existingRecords.push(r));
        }
        existingRecords.forEach(r => {
          if (r.log_source_id) existingSourceIds.add(r.log_source_id);
        });
      } catch (e) {
        log.Error('批量查询movement失败，回退到逐条写入: %v', e.message);
        // 查询失败时回退到原有逐条写入逻辑
        group.list.forEach(it => {
          const _src = _map?.[it.rfid] ? `inbound_and_return_detail&${_map[it.rfid]}` : null;
          if (_src) {
            const existed = Process('models.hv3.stock.stock_movement.Get', { wheres: [{ column: 'log_source_id', value: _src }], limit: 1 })[0];
            if (existed) return;
          }
          Process('models.hv3.stock.stock_movement.Create', {
            rfid: it.rfid,
            operation_type: 'Inbound',
            status_from: null,
            status_to: 'inStock',
            location_from_id: null,
            location_to_id: Number(target_location_id),
            operator_id: Number(userID) || null,
            device_id: null,
            log_source_id: _src
          });
        });
        return;
      }
    }

    // 过滤掉已存在的记录，收集待插入的数据
    const toInsert = movementRecords.filter(r => {
      if (r.log_source_id && existingSourceIds.has(r.log_source_id)) {
        return false; // 已存在，跳过
      }
      return true;
    });

    // 批量插入movement记录
    if (toInsert.length > 0) {
      const insertColumns = ['rfid', 'operation_type', 'status_from', 'status_to', 'location_from_id', 'location_to_id', 'operator_id', 'device_id', 'log_source_id'];
      const insertValues = toInsert.map(r => [
        r.rfid,
        'Inbound',
        null,
        'inStock',
        null,
        Number(target_location_id),
        Number(userID) || null,
        null,
        r.log_source_id
      ]);
      try {
        let BATCH_SIZE = 1800;
        try {
          BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', insertColumns.length, BATCH_SIZE);
        } catch (e) { }
        for (let i = 0; i < insertValues.length; i += BATCH_SIZE) {
          const chunk = insertValues.slice(i, i + BATCH_SIZE);
          Process('models.hv3.stock.stock_movement.insert', insertColumns, chunk);
        }
        console.log(`批量插入 ${toInsert.length} 条movement记录成功`);
      } catch (e) {
        log.Error('批量插入movement失败: %v', e.message);
      }
    }
  });
}

// 注意：原有的 createInventoryRecord 和 updatePendingOrderStatus 辅助函数已被批量操作替代

function buildResultResponse(success, errors) {
  if (errors.length > 0) {
    return Process(
      "scripts.return.Error",
      JSON.stringify(errors),
      200,
      `${success}个耗材入库成功，失败${errors.length}个`
    );
  }
  return Process(
    "scripts.return.Success",
    `${success}个耗材入库成功`,
    "操作成功"
  );
}

// 按货柜进行分类 返回格式{ cabinetID: 1，list: []}
function classifyByCabinet(items) {
  // 初始化一个空对象，用于存储按货柜分类的结果
  let result = {};

  // 遍历每个物品
  items.forEach((item) => {
    //  如果CabinetID 存在result 对象中，需要将item 追加到result[CabinetID].list 数组中。
    //  如果CabinetID 不存在result 对象中，需要创建一个新的对象，将CabinetID 作为键，list 数组作为值，然后将item 追加到list 数组中。
    if (result[item.cabinetID]) {
      result[item.cabinetID].list.push(item);
    } else {
      result[item.cabinetID] = {
        cabinetID: item.cabinetID,
        list: [item],
      };
    }
  });
  // 转换成数组进行返回
  return Object.values(result);
}

// 无单入库需要判断当前系统设置的入库方式是无单入库还是有单入库
// 无单入库 - 参数是新入库的耗材信息 queryStock
function noOrderAddStock(params) {
  let { userID, type, items, target_location_id, bindingId } = params;
  // 判断当前系统设置的入库方式是无单入库还是有单入库，是否与入参的type一致
  let systemConfig = Process("models.hv3.setting.business.Get", {
    select: ["onShelfInboundMethod"],
  })[0];
  if (systemConfig.onShelfInboundMethod !== "noOrder" && type !== "noOrder") {
    return Process(
      "scripts.return.Error",
      `当前系统设置的入库方式是：${systemConfig.onShelfInboundMethod === "hasOrder"
        ? "有单入库"
        : "无单入库"
      }`,
      400,
      "参数格式错误：type不一致"
    );
  }

  // 位置必填
  if (!target_location_id || String(target_location_id).trim().length === 0) {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "参数格式错误：target_location_id 不能为空"
    );
  }
  // 目标地点必须为启用的中心库
  try {
    ensureCenterLocation(target_location_id);
  } catch (e) {
    return Process("scripts.return.Error", null, 400, e.message);
  }

  // 失败记录
  let errorItems = [];
  let successCount = 0; //入库成功数量
  let failCount = 0; //入库失败数量
  const created_at = params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

  // 第一阶段：收集所有SPD查询结果（事务外）
  let allItemsToInsert = [];  // 待入库的所有耗材
  let itemsByCabinet = [];    // 按货柜分组，用于日志记录

  items.forEach((item) => {
    const rfids = item.codeList.join(",");
    try {
      const result = Process("scripts.hv3.spd.spd.queryStock", rfids, bindingId || null);
      if (result.status === 200) {
        // 收集待入库数据
        const cabinetItems = [];
        result.data.items.forEach((stock) => {
          const itemData = {
            name: stock.name,
            code: stock.code,
            unit: stock.unit,
            quantity: stock.quantity,
            supplier: stock.supplier,
            price: stock.price,
            expiryDate: stock.expiryDate,
            batch: stock.batch,
            brand: stock.brand,
            manufacturer: stock.manufacturer,
            num: stock.num,
            productionDate: stock.productionDate,
            rfid: stock.rfid,
            serialNumber: stock.serialNumber,
            sn: stock.sn,
            spec: stock.spec,
            sphCode: stock.sphCode,
            sphId: stock.sphId,
            spsId: stock.spsId,
            cabinetID: item.cabinetID,
            status: "inStock",
            current_location_id: String(target_location_id),
            expiryStatus: "normal",
          };
          allItemsToInsert.push(itemData);
          cabinetItems.push(itemData);
        });
        // 按货柜分组保存，用于后续日志记录
        if (cabinetItems.length > 0) {
          itemsByCabinet.push({
            cabinetID: item.cabinetID,
            items: cabinetItems,
            originalSpdItems: result.data.items
          });
        }
      } else {
        Process("scripts.hv3.log.error.addErrorLog", {
          cabinetID: item.cabinetID,
          reason: result.message + "数据内容：" + JSON.stringify(item.codeList),
          status: "",
          type: "spdException",
          position: "spd 根据院内码获取耗材信息接口",
        });
        errorItems.push({
          cabinetID: item.cabinetID,
          codeList: item.codeList,
          reason: `SPD查询失败: ${result.message}`,
        });
      }
    } catch (error) {
      errorItems.push({
        cabinetID: item.cabinetID,
        codeList: item.codeList,
        reason: error.message,
      });
    }
  });

  // 如果没有有效数据，直接返回
  if (allItemsToInsert.length === 0) {
    if (errorItems.length > 0) {
      return Process(
        "scripts.return.Success",
        `0 个耗材入库成功，入库失败耗材具体详情：${JSON.stringify(errorItems)}`,
        "请求成功"
      );
    }
    return Process("scripts.return.Success", "0 个耗材入库成功", "请求成功");
  }

  // 第二阶段：事务内批量入库
  const MAX_TX_ITEMS = 500;
  for (let i = 0; i < allItemsToInsert.length; i += MAX_TX_ITEMS) {
    const chunk = allItemsToInsert.slice(i, i + MAX_TX_ITEMS);
    try {
      Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.stock.inbound.TxNoOrderInbound', {
        itemsToInsert: chunk,
        target_location_id: Number(target_location_id)
      });
      successCount += chunk.length;
    } catch (txError) {
      // 事务失败，检查是哪些RFID导致的（可能是唯一约束冲突）
      log.Error("无单入库事务失败: %v", txError.message);
      // 回退到逐条处理以识别具体失败项
      chunk.forEach((itemData) => {
        try {
          Process("models.hv3.stock.inventory.Create", itemData);
          successCount++;
        } catch (error) {
          failCount++;
          errorItems.push({
            ...itemData,
            type,
            reason: error.message.includes("UNIQUE constraint failed")
              ? "耗材信息已存在"
              : error.message,
          });
        }
      });
    }
  }

  // 第三阶段：事务外记录日志和movement（日志失败不影响入库结果）
  try {
    itemsByCabinet.forEach((group) => {
      let recordParams = {
        userID,
        orderType: 2,
        items: group.originalSpdItems,
        operationType: "inbound",
        cabinetID: group.cabinetID,
        created_at
      };
      const _ret2 = Process("scripts.hv3.log.operation.addInBoundAndReturnLog", recordParams);
      const _map2 = (_ret2 && _ret2.data && _ret2.data.detailIdsByRfid) ? _ret2.data.detailIdsByRfid : {};
      // 写 movement：Inbound
      group.originalSpdItems.forEach((s) => {
        try {
          const _src = _map2?.[s.rfid] ? `inbound_and_return_detail&${_map2[s.rfid]}` : null;
          if (_src) {
            const existed = Process('models.hv3.stock.stock_movement.Get', { wheres: [{ column: 'log_source_id', value: _src }], limit: 1 })[0];
            if (existed) return;
          }
          Process('models.hv3.stock.stock_movement.Create', {
            rfid: s.rfid,
            operation_type: 'Inbound',
            status_from: null,
            status_to: 'inStock',
            location_from_id: null,
            location_to_id: Number(target_location_id),
            operator_id: Number(userID) || null,
            device_id: null,
            log_source_id: _src
          });
        } catch (e) { log.Error('无单入库movement失败:%v', e.message); }
      });
    });
    // 更新耗材表所有信息
    Process("scripts.hv3.stock.stock.checkDictionaryID");
    Process("scripts.hv3.stock.stock.updateExpiryStatus");
  } catch (logError) {
    log.Error('无单入库日志记录失败（入库已成功）: %v', logError.message);
  }

  if (failCount > 0) {
    return Process(
      "scripts.return.Success",
      `${successCount} 个耗材入库成功， ${failCount} 个耗材,入库失败耗材具体详情： ${JSON.stringify(
        errorItems
      )}`,
      "请求成功"
    );
  }
  return Process(
    "scripts.return.Success",
    `${successCount} 个耗材入库成功`,
    "请求成功"
  );
}

// 无单入库事务函数：批量插入库存记录
// 注意：只使用 inventory 表实际存在的字段
function TxNoOrderInbound(payload) {
  const { itemsToInsert = [], target_location_id } = payload || {};

  if (!Array.isArray(itemsToInsert) || itemsToInsert.length === 0) {
    return true;
  }

  // inventory 表实际存在的字段（参考 inventory.mod.yao）
  const insertColumns = [
    'rfid', 'name', 'code', 'unit', 'number', 'price', 'spec', 'brand',
    'manufacturer', 'cabinetID', 'status', 'current_location_id', 'expiryStatus',
    'batch', 'expiryDate', 'productionDate', 'dictionaryID'
  ];

  let BATCH_SIZE = 1800;
  try {
    BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', insertColumns.length, BATCH_SIZE);
  } catch (e) { }
  for (let i = 0; i < itemsToInsert.length; i += BATCH_SIZE) {
    const chunk = itemsToInsert.slice(i, i + BATCH_SIZE);
    const insertValues = chunk.map(item => [
      item.rfid || '',
      item.name || '',
      item.code || '',
      item.unit || '',
      item.num || item.number || item.quantity || 1,  // SPD返回的可能是num或quantity
      item.price || 0,
      item.spec || '',
      item.brand || '',
      item.manufacturer || '',
      item.cabinetID || 0,  // 这里是传入的cabinetID，来自item.cabinetID
      'inStock',
      Number(target_location_id),
      'normal',
      item.batch || '',
      item.expiryDate || null,
      item.productionDate || null,
      item.dictionaryID || 0
    ]);
    Process('models.hv3.stock.inventory.insert', insertColumns, insertValues);
    console.log(`(Tx-NoOrder) 批量插入第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
  }

  return true;
}

// 需要盘点到一个标签，调用一次接口，从待上架订单中获取到这个标签的信息，然后返回给前端

// 根据耗材唯一码获取耗材信息
function getSingleStockByRfid(rfid, bindingId) {
  try {
    if (!rfid) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要查询的耗材唯一码信息"
      );
    }

    // 先查询库存表；如果库存表没有，再查询待上架表；如果待上架表也没有，返回错误信息
    const stock = Process("models.hv3.stock.inventory.Get", {
      wheres: [{ column: "rfid", value: rfid }],
    })[0];
    if (stock) {
      // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
      return Process(
        "scripts.return.Success",
        { ...stock },
        "查询库存信息成功"
      );
    }
    // 从spd 获取：若传入bindingId则使用指定SPD仓库，否则兼容旧逻辑
    const result = Process("scripts.hv3.spd.spd.queryStock", rfid, bindingId || null);
    if (result.status === 200) {
      return Process("scripts.return.Success", result.data, "查询库存信息成功");
    } else {
      return Process("scripts.return.Error", null, 404, "未查询到库存信息");
    }
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getStockByRfid_bak(rfid) {
  try {
    if (!rfid) {
      return Process(
        "scripts.return.Error",
        "请传入要查询的耗材唯一码信息",
        400,
        "参数格式错误：缺少必要字段"
      );
    }

    // 判断业务设置中是否开启了有单入库
    let systemConfig = Process("models.hv3.setting.business.Get", {
      select: ["onShelfInboundMethod"],
    })[0];

    // 先查询库存表；如果库存表没有，再查询待上架表；如果待上架表也没有，返回错误信息
    const stock = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        { column: "rfid", value: rfid },
        { column: "status", value: "inStock", op: "notin" }, // 不能是 inStock 状态
      ],
    })[0];
    if (stock) {
      // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
      return Process(
        "scripts.return.Success",
        { ...stock },
        "查询库存信息成功"
      );
    }

    // 有单入库查询
    if (systemConfig.onShelfInboundMethod === "hasOrder") {
      const pendingInboundOrder = Process(
        "models.hv3.stock.pending_inbound_order.Get",
        {
          wheres: [{ column: "rfid", value: rfid }],
        }
      );
      if (pendingInboundOrder) {
        // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
        return Process(
          "scripts.return.Success",
          pendingInboundOrder,
          "查询待上架耗材信息成功"
        );
      } else {
        return Process(
          "scripts.return.Error",
          null,
          404,
          "未查询到待上架耗材信息"
        );
      }
    } else {
      // 无单入库查询 - 从spd 获取
      const result = Process("scripts.hv3.spd.spd.queryStock", rfid);
      if (result.status === 200) {
        return Process(
          "scripts.return.Success",
          result.data,
          "查询库存信息成功"
        );
      } else {
        return Process("scripts.return.Error", null, 404, "未查询到库存信息");
      }
    }
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 归还操作
function returnHandle(params) {
  try {
    const { userID, returnList, openDoorTime, closeDoorTime, cabinetID } =
      params; // 解构参数

    if (returnList.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要归还的耗材信息"
      );
    }
    returnList.forEach((item) => {
      // 调用入库日志方法（根据operation.js参数结构调整）
      Process("models.hv3.stock.inventory.Update", item.id, {
        status: "inStock",
      });
    });
    // 调用入库日志方法（根据operation.js参数结构调整）
    Process("scripts.hv3.log.operation. addTakeAndReturnLog", {
      userID,
      cabinetID, // 传入的是货柜ID
      openDoorTime, // 传入的是开门时间
      closeDoorTime, // 传入的是关门时间
      returnList: returnList, // 传入的是待入库的耗材信息
    });

    // 参数校验
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

function getTakeReturnList(params) {
  try {
    const {
      page = 1,
      pagesize = 10,
      userID,
      date,
      recordOrderNumber,
      cabinetId,
      type,
    } = params;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.max(1, parseInt(pagesize, 10) || 10);
    const offset = (pageNum - 1) * pageSize;

    const whereParts = [];
    const args = [];

    if (type) {
      whereParts.push(' AND b.type = ?');
      args.push(String(type));
    }
    if (userID) {
      whereParts.push(' AND a.operatorId = ?');
      args.push(Number(userID));
    }
    if (cabinetId) {
      whereParts.push(' AND a.cabinetID = ?');
      args.push(Number(cabinetId));
    }
    if (date && date.length === 2) {
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
      const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
      whereParts.push(' AND a.openDoorTime BETWEEN ? AND ?');
      args.push(startTime, endTime);
    }
    if (recordOrderNumber) {
      whereParts.push(' AND a.id = ?');
      args.push(Number(recordOrderNumber));
    }

    const fromSql = `FROM TakeAndReturnLog a
      LEFT JOIN TakeAndReturnLogDetail b ON b.operationRecordId = a.id
      LEFT JOIN admin_user u ON a.operatorId = u.id
      LEFT JOIN Cabinet c ON a.cabinetID = c.id
      WHERE 1=1${whereParts.join('')}`;

    const query = new Query('default');

    // total
    const totalRow = query.Get({
      sql: { stmt: `SELECT COUNT(DISTINCT a.id) as total ${fromSql}`, args }
    })?.[0];
    const total = Number(totalRow?.total || 0);

    // page items
    const list = query.Get({
      sql: {
        stmt: `SELECT a.*, u.name as userName, c.name as cabName
          ${fromSql}
          GROUP BY a.id
          ORDER BY a.created_at DESC
          LIMIT ? OFFSET ?`,
        args: [...args, pageSize, offset]
      }
    }) || [];

    // 转换字段格式
    const items = list.map((item) => ({
      ...item,
      isTake: item.isTake > 0 ? true : false,
      isReturn: item.isReturn > 0 ? true : false,
      takeNum: item.takedNum,
      returnNum: item.returnNum,
      cabinet: { name: item.cabName || "" },
      user: { name: item.userName || "" },
    }));
    const data = {
      page: pageNum,
      pagesize: pageSize,
      total: total,
      items: items,
    };
    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/** 获取归还记录列表（分页）
 *
 * @param.page {number} 页码
 * @param.pagesize {number} 每页数量
 * @param.userID {number} 用户ID
 * @param.date {Array} 日期范围，格式为 [startDate, endDate]
 * @param.recordOrderNumber {string} 记录单编号
 * @param.cabinetId {number} 货柜ID
 * @returns
 */
function getReturnOrder(params) {
  try {
    const {
      page = 1,
      pagesize = 10,
      userID,
      date,
      recordOrderNumber,
      cabinetId,
      type,
    } = params;

    // 构建查询条件
    const query = {
      wheres: [{ column: "isReturn", value: 1 }],
      orders: [{ column: "created_at", option: "desc" }],
      withs: {
        user: {
          query: {
            select: ["name"],
          },
        },
        cabinet: {
          query: {
            select: ["name"],
          },
        },
      },
    };

    // 处理过滤条件
    if (userID) {
      query.wheres.push({
        column: "operatorId",
        value: userID,
      });
    }
    if (cabinetId) {
      query.wheres.push({
        column: "cabinetID",
        value: Number(cabinetId),
      });
    }
    if (date && date.length === 2) {
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
      const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
      query.wheres.push(
        { column: "openDoorTime", value: startTime, op: "gt" },
        { column: "openDoorTime", value: endTime, op: "lt" }
      );
    }
    if (recordOrderNumber) {
      query.wheres.push({
        column: "id",
        value: recordOrderNumber,
        op: "match",
      });
    }
    // 执行分页查询
    const { data, total } = Process(
      "models.hv3.log.take_and_return.Paginate",
      query,
      page,
      pagesize
    );

    // 转换字段格式
    const items = data.map((item) => ({
      ...item,
      isTake: item.isTake > 0 ? true : false,
      isReturn: item.isReturn > 0 ? true : false,
      takeNum: item.takedNum,
      returnNum: item.returnNum,
      cabinet: item.cabinet || { name: "" },
      user: item.user || { name: "" },
    }));

    return Process(
      "scripts.return.Success",
      {
        page: Number(page),
        pagesize: Number(pagesize),
        total,
        items,
      },
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "获取取用/归还单列表失败:" + e.message);

    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/** 根据ID 获取归还详情
 * @param.ID {number} 取用/归还单ID
 * @param.type {string} 类型，取值为'take'或'return'
 * @returns
 */
function getReturnOrderDetail(ID, type) {
  if (!ID) {
    return Process(
      "scripts.return.Error",
      "请传入要查询的取用/归还单ID",
      400,
      "参数错误"
    );
  }
  if (type == "type") {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "当前接口是归还查询，暂不支持查询取用详情"
    );
  }
  try {
    const details = Process("models.hv3.log.take_and_return_detail.Get", {
      wheres: [
        { column: "type", value: "return" },
        { column: "operationRecordId", value: ID },
      ],
      select: [
        "id",
        "rfid",
        "name",
        "code",
        "brand",
        "spec",
        "manufacturer",
        "unit",
        "batch",
        "number"
      ],
      limit: 10000,
    });

    let data = details || [];

    // 追加：补充每条归还明细的“来源术间名称”
    try {
      const detailIds = data.map((d) => d.id).filter((id) => id !== null && id !== undefined);
      if (detailIds.length > 0) {
        // 1. 查询与明细关联的库存流转记录（归还）
        const logSourceIds = detailIds.map((id) => `take_and_return_detail&${id}`);
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        const movements = [];
        for (let i = 0; i < logSourceIds.length; i += IN_BATCH_SIZE) {
          const chunk = logSourceIds.slice(i, i + IN_BATCH_SIZE);
          const part =
            Process("models.hv3.stock.stock_movement.Get", {
              wheres: [
                { column: "operation_type", value: "ReturnUnused" },
                { column: "log_source_id", value: chunk, op: "in" }
              ]
            }) || [];
          part.forEach((m) => movements.push(m));
        }
        const movementMap = {};
        movements.forEach((m) => {
          if (m.log_source_id && movementMap[m.log_source_id] == null) {
            movementMap[m.log_source_id] = m;
          }
        });

        // 2. 收集来源位置ID，批量查询地点名称
        const locationIds = Array.from(
          new Set(
            movements
              .map((m) => m.location_from_id)
              .filter((v) => v !== null && v !== undefined)
          )
        );
        const locationMap = {};
        if (locationIds.length > 0) {
          const idChunks = [];
          for (let i = 0; i < locationIds.length; i += IN_BATCH_SIZE) {
            idChunks.push(locationIds.slice(i, i + IN_BATCH_SIZE));
          }
          idChunks.forEach((chunk) => {
            const locations =
              Process("models.hv3.stock.locations.Get", {
                select: ["id", "name"],
                wheres: [{ column: "id", value: chunk, op: "in" }]
              }) || [];
            locations.forEach((loc) => {
              if (loc.id != null) {
                locationMap[loc.id] = loc.name;
              }
            });
          });
        }

        // 3. 为每条明细注入来源术间名称
        data = data.map((item) => {
          const key = `take_and_return_detail&${item.id}`;
          const mv = movementMap[key];
          const locId = mv && mv.location_from_id != null ? mv.location_from_id : null;
          const sourceOperatingRoomName = locId != null && locationMap[locId] ? locationMap[locId] : "";
          return {
            ...item,
            sourceOperatingRoomName
          };
        });
      }
    } catch (e) {
      log.Error("%v", "获取归还明细来源术间信息失败:" + e.message);
    }

    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
// 新增公共分页处理函数
function paginateResults(dataArray, page, pagesize) {
  const start = (page - 1) * pagesize;
  const end = start + pagesize;
  return {
    page,
    pagesize,
    total: dataArray.length,
    items: dataArray.slice(start, end),
  };
}
