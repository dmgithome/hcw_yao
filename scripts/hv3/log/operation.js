// 入库,退库，取用，归还操作记录相关方法

// 创建入库/退库操作记录
/**@param {} params
 * userID: 用户ID
 * orderType: 订单类型，1: 有单入库，2: 无单入库
 * items: 入库的耗材信息，[{name, code, unit, quantity, supplier, price, expiryDate, cabinetID}]
 * cabinetID: 货柜ID
 * operationType: 操作类型，inbound-入库；return - 退库
 * reason: 操作原因，可选
 * @returns
 */
function addInBoundAndReturnLog(params) {
  try {
    console.log("params", params);
    let {
      userID,
      orderType,
      items,
      cabinetID,
      operationType,
      reason = "",
      created_at,
    } = params;

    if (!created_at) {
      created_at = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    }

    let time = created_at;
    const orderNo = generateOrderNo(operationType);
    // 创建主订单记录
    let value = {
      orderNo,
      userID,
      time,
      cabinetID: Array.isArray(cabinetID) ? cabinetID : Number(cabinetID),
      orderType: orderType === 1 ? "hasOrder" : "noOrder", // 转换订单类型枚举
      number: items.length | 0, // 计算总数
      operationType,
      created_at
    };
    if (reason) {
      value.reason = reason;
    }
    console.log("value", value);
    const mainOrder = Process(
      "models.hv3.log.inbound_and_return_order.Create",
      value
    );
    console.log("mainOrder", mainOrder);

    // 批量创建明细记录（分块处理，每次最多1800条）
    if (items.length > 0) {
      const detailColumns = [
        'name', 'brand', 'code', 'unit', 'manufacturer', 'spec',
        'number', 'rfid', 'batch', 'cabinetID', 'inboundOutboundOrderID',
        'expiryDate', 'productionDate', 'created_at'
      ];

      let BATCH_SIZE = 1800; // 每批次插入的最大数量
      try {
        BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', detailColumns.length, BATCH_SIZE);
      } catch (e) { }
      let totalInserted = 0;

      // 分块处理大批量数据
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        const detailValues = chunk.map((item) => [
          item.name || '',
          item.brand || '',
          item.code || '',
          item.unit || '',
          item.manufacturer || '',
          item.spec || '',
          Number(operationType === "inbound" ? (item.quantity ?? item.number ?? item.num ?? 1) : (item.number ?? item.num ?? 1)),
          item.rfid || '',
          item.batch || '',
          operationType === "inbound" ? Number(cabinetID) : item.cabinetID || Number(cabinetID),
          mainOrder,
          item.expiryDate || null,
          item.productionDate || null,
          created_at
        ]);

        Process('models.hv3.log.inbound_and_return_detail.insert', detailColumns, detailValues);
        totalInserted += chunk.length;
        console.log(`批量插入入库明细第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
      }

      console.log(`批量插入入库明细完成：总共插入 ${totalInserted} 条记录`);
    }

    // 回查本次写入的明细ID，构建 rfid -> detailId 映射（供 movement.log_source_id 使用）
    let detailIdsByRfid = {};
    try {
      const details = Process("models.hv3.log.inbound_and_return_detail.Get", {
        select: ["id", "rfid"],
        limit: items.length,
        wheres: [{ column: "inboundOutboundOrderID", value: Number(mainOrder) }]
      }) || [];
      details.forEach(d => { if (d.rfid) detailIdsByRfid[d.rfid] = d.id; });
    } catch (e) {
      console.log("查询入库/退库明细ID失败:", e.message);
    }

    return Process(
      "scripts.return.Success",
      {
        orderNo,
        orderId: Number(mainOrder),
        time,
        itemsCount: items.length,
        detailIdsByRfid
      },
      "操作成功"
    );
  } catch (e) {
    // log.Error("%v", "创建入库操作记录失败:" + e.message);
    console.log("创建入库操作记录失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `异常:${e.message}`);
  }
}

// 生成订单号方法（RK/TK前缀 + 年月日时分秒）
function generateOrderNo(operationType) {
  const prefix = operationType === "inbound" ? "RK" : "TK";
  const now = new Date();
  const timePart = now
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14) // 取年月日时分秒
    .replace(/\.\d+Z$/, "");
  return prefix + timePart + Process("utils.str.UUID").replace(/-/g,"");
}

/** 创建取用/归还操作记录
 * @param {} params
 * userID: 用户ID
 * orderType: 订单类型，1: 有单入库，2: 无单入库
 * items: 入库的耗材信息，[{name, code, unit, quantity, supplier, price, expiryDate, cabinetID}]     * operationType: 操作类型，inbound-入库；return - 退库
 * reason: 操作原因，可选
 * @returns
 */

  function addTakeAndReturnLog(params) {
  try {
    console.log("params", params);
    log.Info("%v", "开始创建取用/归还操作记录");
    let {
      operatorId,
      openDoorTime,
      closeDoorTime,
      operatingRoomID,
      takeList,
      returnList,
      cabinetID
    } = params;

    // 统一使用服务器时间，避免多PDA时钟不同步导致数据混乱
    const serverTimestamp = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

    // 处理取用明细
    let takeErrorItems = [];
    if (takeList.length > 0)
      updateInventoryStatus(
        takeList.map((item) => item.rfid),
        "taken",
        operatingRoomID || null
      ); // 取用：将库存状态改为 taken（外出）
    if (returnList.length > 0)
      updateInventoryStatus(
        returnList.map((item) => item.rfid),
        "inStock",
        operatingRoomID || null
      ); // 归还：将库存状态改为 inStock（在库）

    // 创建主操作记录
    const mainRecord = Process("models.hv3.log.take_and_return.Create", {
      operatorId: Number(operatorId),
      openDoorTime: openDoorTime,
      closeDoorTime: closeDoorTime,
      isTake: takeList.length > 0,
      isReturn: returnList.length > 0,
      takedNum: takeList.length,
      returnNum: returnList.length,
      cabinetID: cabinetID,
      created_at: serverTimestamp,
    });

    // 批量处理取用和归还明细
    const allDetailItems = [];
    const detailColumns = [
      'rfid', 'name', 'code', 'brand', 'spec', 'manufacturer', 'unit',
      'batch', 'type', 'number', 'operationRecordId', 'expiryDate',
      'productionDate', 'created_at'
    ];

    // 处理取用明细
    takeList.forEach((item) => {
      allDetailItems.push([
        item.rfid || '',
        item.name || '',
        item.code || '',
        item.brand || '',
        item.spec || '',
        item.manufacturer || '',
        item.unit || '',
        item.batch || '',
        'take',
        1,
        mainRecord,
        item.expiryDate || null,
        item.productionDate || null,
        serverTimestamp
      ]);
    });

    // 处理归还明细
    returnList.forEach((item) => {
      allDetailItems.push([
        item.rfid || '',
        item.name || '',
        item.code || '',
        item.brand || '',
        item.spec || '',
        item.manufacturer || '',
        item.unit || '',
        item.batch || '',
        'return',
        1,
        mainRecord,
        item.expiryDate || null,
        item.productionDate || null,
        serverTimestamp
      ]);
    });

    // 批量插入明细记录（分块处理，每次最多1800条）
    if (allDetailItems.length > 0) {
      let BATCH_SIZE = 1800; // 每批次插入的最大数量
      try {
        BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', detailColumns.length, BATCH_SIZE);
      } catch (e) { }
      let totalInserted = 0;

      // 分块处理大批量数据
      for (let i = 0; i < allDetailItems.length; i += BATCH_SIZE) {
        const chunk = allDetailItems.slice(i, i + BATCH_SIZE);
        Process('models.hv3.log.take_and_return_detail.insert', detailColumns, chunk);
        totalInserted += chunk.length;
        console.log(`批量插入取用/归还明细第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
      }

      console.log(`批量插入取用/归还明细完成：总共插入 ${totalInserted} 条记录`);
    }

    // if (takeErrorItems.length > 0 || returnErrorItems.length > 0) {
    //     Process('models.hv3.log.take_and_return.Update', mainRecord, {
    //         isTake: takeList.length - takeErrorItems.length > 0 ? true : false,
    //         isReturn: returnList.length - returnErrorItems.length > 0 ? true : false,
    //         takedNum: takeList.length - takeErrorItems.length,
    //         returnNum: returnList.length - returnErrorItems.length
    //     });

    //     log.Error('%v', '部分耗材状态异常:' + JSON.stringify(takeErrorItems) + JSON.stringify(returnErrorItems));
    //     return Process('scripts.return.Error', { takeErrorItems, returnErrorItems }, 404, "部分耗材状态异常");
    // }
    log.Info("%v", "创建取用/归还操作记录成功");
    console.log("创建取用/归还操作记录成功");
    // 返回成功响应，包含主操作记录ID和详细操作记录ID列表，以及操作成功提示消息，以及操作成功的数量
    // 可以根据需要返回更多信息，如操作时间、操作人等，根据实际需求进行扩展.
    // 回查明细ID，构建 rfid -> detailId 映射
    let detailIdsByRfid = {};
    try {
      const details = Process("models.hv3.log.take_and_return_detail.Get", {
        select: ["id", "rfid"],
        limit: allDetailItems.length,
        wheres: [{ column: "operationRecordId", value: Number(mainRecord) }]
      }) || [];
      details.forEach(d => { if (d.rfid) detailIdsByRfid[d.rfid] = d.id; });
    } catch (e) {
      console.log("查询取用/归还明细ID失败:", e.message);
    }

    return Process(
      "scripts.return.Success",
      {
        recordId: mainRecord,
        takeCount: takeList.length,
        returnCount: returnList.length,
        detailIdsByRfid
      },
      "操作记录创建成功"
    );
  } catch (e) {
    log.Error("%v", "创建取用/归还操作记录失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
// 更新库存状态
function updateInventoryStatus(ids, status, operatingRoomID = null) {
  const list = Array.isArray(ids) ? ids : [];
  if (list.length === 0) return;

  let IN_BATCH_SIZE = 50000;
  try {
    IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
  } catch (e) { IN_BATCH_SIZE = 900; }

  for (let i = 0; i < list.length; i += IN_BATCH_SIZE) {
    const chunk = list.slice(i, i + IN_BATCH_SIZE);
    Process(
      "models.hv3.stock.inventory.updatewhere",
      {
        wheres: [{ column: "rfid", value: chunk, op: "in" }],
      },
      { status: status, operatingRoomID }
    );
  }
}

function testAddTakeAndReturnLog() {
  try {
    // 从库存模型获取测试数据
    const testInventory = Process("models.hv3.stock.inventory.Get", {
      limit: 2,
    });

    console.log("测试库存数据:", testInventory);

    // 构造测试参数
    const params = {
      userId: 1,
      openDoorTime: "2024-05-20 09:00:00",
      closeDoorTime: "2024-05-20 09:02:30",
      cabinetID: 1,
      takeList: [{ ...testInventory[0], type: "take" }],
      returnList: [{ ...testInventory[1], type: "return" }],
    };

    // 执行测试
    const result = addTakeAndReturnLog(params);

    // 验证结果
    if (result.status === 200) {
      console.log("测试通过 ✅");
      console.log("生成记录ID:", result.data.recordId);
      console.log("取用数量:", result.data.takeCount);
      console.log("归还数量:", result.data.returnCount);
    } else {
      console.log("测试失败 ❌", result);
    }

    return result;
  } catch (e) {
    console.log("测试异常:", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function test() {
  return Process("models.hv3.log.inbound_and_return_detail.get", {});
}

function submitTransfers(payload) {
  const docs=payload.docs;
  const stamp=Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  new Query("default").Run({sql:{
    stmt:"INSERT INTO legacy_transfer(doc,dest,actor,device,reason,stamp) SELECT value,?,?,?,?,? FROM json_each(?)",
    args:[Number(payload.dest),Number(payload.actor)||null,payload.device||null,payload.reason||"",stamp,JSON.stringify(docs)]}});
  return true;
}
