/**
 * 入库，取用相关操作
 * @author zlr
 */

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
    const { userID, type, items, target_location_id } = params;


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

    // 预分配数组和对象，提高性能（移到try块外面，解决作用域问题）
    let successItems = {}; // 按货柜分类的成功项
    let successList = new Array(items.length); // 预分配数组大小
    let errorItems = [];
    let successCount = 0;

    // 优化：批量查询所有需要的数据
    const uniqueCodes = [...new Set(items.map(item => item.code).filter(code => code))];
    const allRfids = items.map(item => item.rfid).filter(rfid => rfid);

    let dictionaryMap = {};
    let existingInventoryMap = {};

    // 批量查询字典数据
    if (uniqueCodes.length > 0) {
      const allDictionaries = Process("models.hv3.dictionary.all.Get", {
        select: [
          "id",
          "subCode",
          "name",
          "specifiacation",
          "brand",
          "manufacturer",
          "salePrice",
          "unit",
          "manufacturer"
        ],
        wheres: [{ column: "subCode", value: uniqueCodes, op: "in" }]
      });

      allDictionaries.forEach(dict => {
        dictionaryMap[dict.subCode] = dict;
      });
    }

    // 🚀 关键优化：批量查询库存数据，避免N次单独查询
    if (allRfids.length > 0) {
      const existingInventories = Process("models.hv3.stock.inventory.Get", {
        wheres: [{ column: "rfid", value: allRfids, op: "in" }]
      });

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
    items.forEach((item, index) => {
      // 判读item.code 是否存在
      if (!item.code) {
        errorItems.push({ item, reason: `耗材 ${item.name} 未存在耗材中字典` });
        return;
      }

      // 从预先查询的字典数据中获取对应的数据
      const dictionary = dictionaryMap[item.code];
      if (dictionary) {
        item.spec = dictionary.specifiacation; // 规格
        item.unit = dictionary.unit; // 单位
        item.price = dictionary?.price || dictionary?.salePrice || 0; // 单价
        item.brand = dictionary.brand; // 品牌
        item.manufacturer = dictionary.manufacturer; // 厂家
        item.dictionaryID = dictionary?.id || 0; // 字典ID
      }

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
          cabinetID: item.cabinetID,
        });
        if (type === "hasOrder") {
          pendingOrderRfids.push(item.rfid);
        }
      }

      // 统一处理成功项分类
      if (successItems[item.cabinetID]) {
        successItems[item.cabinetID].list.push(item);
      } else {
        successItems[item.cabinetID] = {
          cabinetID: item.cabinetID,
          list: [item],
        };
      }
      successList[successCount++] = item; // 使用预分配数组和计数器
    });

    // 调整成功列表的实际长度
    successList.length = successCount;

    // 第二阶段：批量数据库操作（事务内执行）
    try {
      const classified = Object.values(successItems);
      const updateRfids = itemsToUpdate.map(item => item.rfid);
      const firstCabinetID = (items && items[0] && items[0].cabinetID) ? items[0].cabinetID : null;

      Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.stock.inbound.TxHasOrderInbound', {
        itemsToInsert,
        updateRfids,
        pendingOrderRfids,
        target_location_id: Number(target_location_id),
        userID,
        type,
        classified,
        firstCabinetID
      });
    } catch (batchError) {
      console.error("批量操作失败:", batchError.message);
      log.Error("批量操作失败: %v", batchError.message);
      // 如果批量操作失败，将所有成功项移到错误项中
      successList.forEach(item => {
        errorItems.push({ item, reason: `批量操作失败: ${batchError.message}` });
      });
      successList = [];
      successItems = {};
    }

    // 记录操作日志（批量处理）
    // if (successList.length > 0) {
    //   // 按货柜分类

    //   // 批量更新库存状态
    //   // Process("scripts.hv3.stock.stock.checkDictionaryID");

    //   //向spd提交无单上架信息
    //   // if (type === "noOrder") {
    //   //   log.Info("无单入库，入库信息发送给spd");
    //   //   console.log("无单入库，入库信息发送给spd");
    //   //   const rifds = items.map((item) => item.rfid).join(",");
    //   //   const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
    //   //   if (!sdCode) {
    //   //     console.log("未查询到智能柜绑定信息,向spd提交无单上架信息终止");
    //   //     log.Error("未查询到智能柜绑定信息,向spd提交无单上架信息终止");
    //   //   } else {

    //   //     const cabinetID = items[0].cabinetID;
    //   //     let cabinetCode = "";
    //   //     if (cabinetID) {
    //   //       const cabinet = Process("models.hv3.cabinet.cabinet.Get", {
    //   //         wheres: [{ column: "id", value: cabinetID }],
    //   //       })[0];
    //   //       if (cabinet) {
    //   //         cabinetCode = cabinet.macAddress || "";
    //   //       }
    //   //     }
    //   //     const createDate = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    //   //     const spdParams = {
    //   //       sdCode, cabinetCode, createDate, rifds, userName
    //   //     }
    //   //     console.log("无单入库，向spd提交无单上架的参数：", JSON.stringify(spdParams));
    //   //     log.Info("%v", " 无单入库 向spd提交无单上架的参数：" + JSON.stringify(spdParams));
    //   //     const spdResult = Process("scripts.hv3.spd.dataToSpd.inboundRecordToSpd", spdParams);
    //   //     log.Info("%v", " 向spd提交入库上架记录 结果》》》" + JSON.stringify(spdResult));
    //   //   }
    //   // }
    // }

    // 批量更新库存状态
    // Process("scripts.hv3.stock.stock.checkDictionaryID");
    // Process("scripts.hv3.stock.stock.updateExpiryStatus");

    //向spd提交无单上架信息（根据业务策略关闭）
    if (type === "noOrder" && successList.length > 0) {
      try {
        const cfg = Process("models.hv3.setting.business.Get", {})[0] || {};
        const disabled = (cfg.disableNoOrderSpdPush === true) || (cfg.disableNoOrderSpdPush === 1) || (cfg.disableNoOrderSpdPush === "true");
        if (disabled || cfg.disableNoOrderSpdPush === undefined) {
          log.Info("%v", "无单入库SPD推送已关闭，跳过外部上报");
        } else {
          log.Info("%v", "无单入库SPD推送开关为开启，但根据策略当前不推送（占位）");
        }
      } catch (e) {
        log.Error("无单入库SPD推送关闭检查异常:%v", e.message);
      }
    }
    //向spd提交有单上架信息（根据业务策略关闭）
    else if (type === "hasOrder" && successList.length > 0) {
      try {
        const cfg = Process("models.hv3.setting.business.Get", {})[0] || {};
        const disabled = (cfg.disableHasOrderSpdPush === true) || (cfg.disableHasOrderSpdPush === 1) || (cfg.disableHasOrderSpdPush === "true");
        if (disabled || cfg.disableHasOrderSpdPush === undefined) {
          // 默认视为关闭，直接跳过推送
          log.Info("%v", "有单入库SPD推送已关闭，跳过外部上报");
        } else {
          // 兼容：若未来开启再恢复（保留最小逻辑占位，不构造orders以免误推）
          log.Info("%v", "有单入库SPD推送开关为开启，但已根据策略禁止构建和推送（占位）");
        }
      } catch (e) {
        // 任何异常也不影响主流程
        log.Error("有单入库SPD推送关闭检查异常:%v", e.message);
      }
    }

    // 返回结果优化
    return buildResultResponse(successList.length, errorItems);
  } catch (e) {
    console.log("有单入库失败: %v | 堆栈: %v", e.message, e.stack); // 打印错误信息到控制台，方便调试
    log.Error("有单入库失败: %v | 堆栈: %v", e.message, e.stack);
    return Process("scripts.return.Error", null, 404, `异常:${e.message}`);
  }
}

// 事务封装：有单入库核心写入（插入/更新库存 → 更新待上架状态 → 记录主/明细与movement）
function TxHasOrderInbound(payload) {
  const {
    itemsToInsert = [],
    updateRfids = [],
    pendingOrderRfids = [],
    target_location_id,
    userID,
    type,
    classified = [],
    firstCabinetID = null
  } = payload || {};

  // 批量插入新的库存记录
  if (Array.isArray(itemsToInsert) && itemsToInsert.length > 0) {
    const insertColumns = ['rfid', 'name', 'code', 'unit', 'number', 'price', 'spec', 'brand', 'manufacturer', 'dictionaryID', 'cabinetID', 'status', 'current_location_id', 'expiryStatus', 'batch', 'expiryDate', 'productionDate'];
    const BATCH_SIZE = 1800;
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
    Process('models.hv3.stock.inventory.updatewhere',
      {
        wheres: [{ column: 'rfid', value: updateRfids, op: 'in' }]
      },
      {
        status: 'inStock',
        current_location_id: Number(target_location_id)
      }
    );
    console.log(`(Tx) 批量更新 ${updateRfids.length} 条库存记录成功`);
  }

  // 批量更新 pending_inbound_order 状态（仅 hasOrder）
  if (type === 'hasOrder' && Array.isArray(pendingOrderRfids) && pendingOrderRfids.length > 0) {
    Process('models.hv3.stock.pending_inbound_order.updatewhere',
      {
        wheres: [{ column: 'rfid', value: pendingOrderRfids, op: 'in' }]
      },
      {
        type: 'completed',
        cabinetID: firstCabinetID
      }
    );
    console.log(`(Tx) 批量更新 ${pendingOrderRfids.length} 条待入库订单状态成功`);
  }

  // 记录主/明细 + movement（按货柜分组）
  classified.forEach((group) => {
    const _ret = Process('scripts.hv3.log.operation.addInBoundAndReturnLog', {
      userID,
      orderType: type === 'hasOrder' ? 1 : 2,
      items: group.list,
      cabinetID: group.cabinetID,
      operationType: 'inbound'
    });
    const _map = (_ret && _ret.data && _ret.data.detailIdsByRfid) ? _ret.data.detailIdsByRfid : {};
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
  });

  return true;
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
  let { userID, type, items, target_location_id } = params;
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

  // 失败记录
  let errorItems = [];
  let successCount = 0; //入库成功数量
  let failCount = 0; //入库失败数量 yao run scripts.hv3.utils.time.testCurrentTimeInTimezone
  const created_at = params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

  // 遍历每个货柜的codeList
  items.forEach((item) => {
    // 将codeList拼接成逗号分隔字符串
    const rfids = item.codeList.join(",");
    try {
      // 调用SPD接口查询库存信息
      const result = Process("scripts.hv3.spd.spd.queryStock", rfids);
      if (result.status === 200) {
        // 保存到库存表，添加货柜ID
        result.data.items.forEach((stock) => {
          // 更新后的解构赋值
          try {
            let {
              name,
              code,
              unit,
              quantity,
              supplier,
              price,
              expiryDate,
              batch,
              brand,
              manufacturer,
              num,
              productionDate,
              rfid,
              serialNumber,
              sn,
              spec,
              sphCode,
              sphId,
              spsId,
            } = stock;

            Process("models.hv3.stock.inventory.Create", {
              // 保留原有字段
              name,
              code,
              unit,
              quantity,
              supplier,
              price,
              expiryDate,
              // 新增业务字段
              batch,
              brand,
              manufacturer,
              num,
              productionDate,
              rfid,
              serialNumber,
              sn,
              spec,
              sphCode,
              sphId,
              spsId,
              // 系统字段
              cabinetID: item.cabinetID,
              status: "inStock",
              current_location_id: String(target_location_id),
              expiryStatus: "normal",
            });
            successCount++;
          } catch (error) {
            failCount++;
            errorItems.push({
              ...stock,
              type,
              reason: error.message.includes("UNIQUE constraint failed")
                ? "耗材信息已存在"
                : error.message,
            });
          }
        });
        // 操作记录，更新耗材表
        let recordParams = {
          userID,
          orderType: 2,
          items: result.data.items,
          operationType: "inbound",
          cabinetID: item.cabinetID,
          created_at
        };
        const _ret2 = Process("scripts.hv3.log.operation.addInBoundAndReturnLog", recordParams);
        const _map2 = (_ret2 && _ret2.data && _ret2.data.detailIdsByRfid) ? _ret2.data.detailIdsByRfid : {};
        // 写 movement：Inbound
        result.data.items.forEach((s) => {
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
            })
          } catch (e) { log.Error('无单入库movement失败:%v', e.message) }
        })
        // 更新耗材表所有信息
        Process("scripts.hv3.stock.stock.checkDictionaryID");
        Process("scripts.hv3.stock.stock.updateExpiryStatus"); // 更新耗材状态
      } else {
        Process("scripts.hv3.log.error.addErrorLog", {
          cabinetID: item.cabinetID,
          reason: result.message + "数据内容：" + JSON.stringify(item.codeList),
          status: "",
          type: "spdException",
          position: "spd 根据院内码获取耗材信息接口",
        });
        throw new Error(`查询失败: ${result.message}`);
      }
    } catch (error) {
      let reason;

      //    记录失败的内容到日志表中，方便后续处理
      errorItems.push({
        cabinetID: item.cabinetID,
        codeList: item.codeList,
        reason,
      });
    }
  });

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

// 需要盘点到一个标签，调用一次接口，从待上架订单中获取到这个标签的信息，然后返回给前端

// 根据耗材唯一码获取耗材信息
function getSingleStockByRfid(rfid) {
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
    // 从spd 获取
    const result = Process("scripts.hv3.spd.spd.queryStock", rfid);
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

// 通用导出工具（内联版本，用于归还记录导出）
function exportTableExcel(tableId, query, filenamePrefix, maxRows, batchSize) {
  maxRows = maxRows || 50000;
  batchSize = batchSize || 2000;

  const searchRes =
    Process('yao.table.Search', tableId, query || {}, 1, 1) || {};
  const total = Number(searchRes.total || 0);

  if (!total || total <= 0) {
    return Process(
      'scripts.return.Error',
      null,
      400,
      '没有可导出的数据'
    );
  }

  if (total > maxRows) {
    return Process(
      'scripts.return.Error',
      null,
      400,
      `导出数量 ${total} 超过限制 ${maxRows} 条，请缩小筛选范围后再试`
    );
  }

  const now = new Date();
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const HH = pad(now.getHours());
  const MM = pad(now.getMinutes());
  const SS = pad(now.getSeconds());
  const safePrefix = (filenamePrefix || 'export').replace(/[\s]/g, '');
  const filename = `${safePrefix}_${yyyy}${mm}${dd}_${HH}${MM}${SS}.xlsx`;

  const relativePath = Process(
    'yao.table.Export',
    tableId,
    query || {},
    batchSize
  );

  const fileResult = Process('flows.fs.attachment', 'public', relativePath);
  fileResult.filename = filename;

  return fileResult;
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
    let sql = `select a.*,u.name as userName,c.name as cabName from TakeAndReturnLog a 
    left join TakeAndReturnLogDetail b on b.operationRecordId=a.id 
    left join admin_user u on a.operatorId=u.id 
    left join Cabinet c on a.cabinetID=c.id
    where 1=1 `;
    if (type) {
      sql += ` and b.type = '${type}'`;
    }
    // 处理过滤条件
    if (userID) {
      sql += ` and a.operatorId = ${userID}`;
    }
    if (cabinetId) {
      sql += ` and a.cabinetId = ${Number(cabinetId)}`;
    }
    if (date && date.length === 2) {
      const [startDate, endDate] = date.sort();
      sql += ` and a.openDoorTime between '${startDate} 00:00:00' and '${endDate} 23:59:59'`;
    }
    if (recordOrderNumber) {
      sql += ` and a.id = ${recordOrderNumber}`;
    }
    sql += ` GROUP BY a.id order by a.created_at desc `;
    console.log("sql", sql);
    const query = new Query("default");
    //use statement
    const list = query.Get({
      sql: { stmt: sql, args: [] },
    });
    console.log(list.length);

    let paginateObj = paginateResults(list, page, pagesize);
    // 转换字段格式
    const items = paginateObj.items.map((item) => ({
      ...item,
      isTake: item.isTake > 0 ? true : false,
      isReturn: item.isReturn > 0 ? true : false,
      takeNum: item.takedNum,
      returnNum: item.returnNum,
      cabinet: { name: item.cabName || "" },
      user: { name: item.userName || "" },
    }));
    const data = {
      page: paginateObj.page,
      pagesize: paginateObj.pagesize,
      total: paginateObj.total,
      items: items,
    };
    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 导出归还记录列表为 Excel（按取用/归还日志表）
function exportTakeReturnList(params) {
  try {
    const { userID, date, recordOrderNumber, cabinetId } = params || {};

    const query = {
      wheres: [],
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

    // 仅导出归还记录：isReturn=1
    query.wheres.push({ column: "isReturn", value: 1 });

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
      const [startDate, endDate] = date.sort();
      query.wheres.push(
        { column: "openDoorTime", value: `${startDate} 00:00:00`, op: "gt" },
        { column: "openDoorTime", value: `${endDate} 23:59:59`, op: "lt" }
      );
    }
    if (recordOrderNumber) {
      query.wheres.push({
        column: "id",
        value: recordOrderNumber,
        op: "match",
      });
    }

    return exportTableExcel(
      "hv3.log.take_and_return",
      query,
      "归还记录",
      50000,
      2000
    );
  } catch (e) {
    log.Error("%v", "导出归还记录失败:" + e.message);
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
      const [startDate, endDate] = date.sort();
      query.wheres.push(
        { column: "openDoorTime", value: `${startDate} 00:00:00`, op: "gt" },
        { column: "openDoorTime", value: `${endDate} 23:59:59`, op: "lt" }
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
        const movements =
          Process("models.hv3.stock.stock_movement.Get", {
            wheres: [
              { column: "operation_type", value: "ReturnUnused" },
              { column: "log_source_id", value: logSourceIds, op: "in" }
            ]
          }) || [];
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
          const locations =
            Process("models.hv3.stock.locations.Get", {
              select: ["id", "name"],
              wheres: [{ column: "id", value: locationIds, op: "in" }]
            }) || [];
          locations.forEach((loc) => {
            if (loc.id != null) {
              locationMap[loc.id] = loc.name;
            }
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
