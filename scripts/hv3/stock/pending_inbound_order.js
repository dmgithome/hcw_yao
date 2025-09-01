// 待上架单的相关操作

// 根据 rfid 获取待上架耗材信息
function getPendingInboundOrderByRfid(rfid) {
  try {
    if (!rfid) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要查询的耗材唯一码信息"
      );
    }
    const pendingInboundOrder = Process(
      "models.hv3.stock.pending_inbound_order.Get",
      {
        wheres: [{ column: "rfid", value: rfid }],
      }
    )[0];
    if (!pendingInboundOrder) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "未查询到待上架耗材信息"
      );
    }
    return Process(
      "scripts.return.Success",
      pendingInboundOrder,
      "查询待上架耗材信息成功"
    );
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 从视图中获取待上架耗材信息
function getPendingInboundOrderFromView(startDate) {
  try {
    console.warn("从视图中获取待上架耗材信息");
    // 获取上次记录的时间

    console.warn("startDate:", startDate);
    let _data = Process(
      "scripts.hv3.connect_db.db.getPendingInboundOrder",
      startDate
    );
    if (_data.length === 0) {
      console.warn("暂无需要新的待上架单数据");

      return Process("scripts.return.Success", [], "暂无需要新的待上架单数据");
    }

    return Process("scripts.return.Success", _data, "获取待上架耗材信息成功");
  } catch (e) {
    log.Error("%v", "从视图中获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 创建待上架单记录（优化版本：批量插入 + 分块处理）
function createPendingInboundOrder(params) {
  try {
    console.log("createPendingInboundOrder params length:", Array.isArray(params) ? params.length : 1);

    if (Array.isArray(params)) {
      let errorItems = [];
      let successCount = 0;
      let failCount = 0;

      // 第一阶段：批量去重检查
      const allRfids = params.map(item => item.rfid).filter(rfid => rfid);
      const allOrderNos = [...new Set(params.map(item => item.orderNo).filter(orderNo => orderNo))];

      let existingRecordsMap = {};
      if (allRfids.length > 0) {
        // 批量查询现有记录，避免N次单独查询
        const existingRecords = Process("models.hv3.stock.pending_inbound_order.Get", {
          wheres: [
            { column: "rfid", value: allRfids, op: "in" },
            { column: "type", value: "pending" }
          ]
        });

        // 建立映射表，便于快速查找
        existingRecords.forEach(record => {
          const key = `${record.rfid}_${record.orderNo}`;
          existingRecordsMap[key] = record;
        });

        console.log(`批量去重检查：查询 ${allRfids.length} 个RFID，找到 ${existingRecords.length} 条现有记录`);
      }

      // 第二阶段：数据预处理和分类
      let itemsToInsert = [];

      params.forEach((item) => {
        const key = `${item.rfid}_${item.orderNo}`;

        // 检查是否已存在
        if (existingRecordsMap[key]) {
          failCount++;
          errorItems.push({
            ...item,
            reason: "耗材信息已存在"
          });
          return;
        }

        // 数据格式化和验证
        try {
          const formattedItem = {
            orderNo: item.orderNo || '',
            name: item.name || '',
            rfid: item.rfid || '',
            spec: item.spec || '',
            batch: item.batch || '',
            code: item.code || '',
            quantity: item.quantity || 1,
            unit: item.unit || '',
            productionDate: new Date(item.productionDate).toISOString().split("T")[0],
            expiryDate: new Date(item.expiryDate).toISOString().split("T")[0],
            type: "pending",
            consumePermission: item.consumePermission || null,
          };

          itemsToInsert.push(formattedItem);
        } catch (e) {
          failCount++;
          errorItems.push({
            ...item,
            reason: `数据格式错误: ${e.message}`
          });
        }
      });

      // 第三阶段：批量插入（分块处理，每次最多1800条）
      if (itemsToInsert.length > 0) {
        const BATCH_SIZE = 1800; // 每批次插入的最大数量
        const insertColumns = [
          'orderNo', 'name', 'rfid', 'spec', 'batch', 'code',
          'quantity', 'unit', 'productionDate', 'expiryDate',
          'type', 'consumePermission'
        ];

        // 分块处理大批量数据
        for (let i = 0; i < itemsToInsert.length; i += BATCH_SIZE) {
          const chunk = itemsToInsert.slice(i, i + BATCH_SIZE);
          const insertValues = chunk.map(item => [
            item.orderNo,
            item.name,
            item.rfid,
            item.spec,
            item.batch,
            item.code,
            item.quantity,
            item.unit,
            item.productionDate,
            item.expiryDate,
            item.type,
            item.consumePermission
          ]);

          try {
            Process('models.hv3.stock.pending_inbound_order.insert', insertColumns, insertValues);
            successCount += chunk.length;
            console.log(`批量插入待上架单第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
          } catch (batchError) {
            console.error(`批量插入第 ${Math.floor(i / BATCH_SIZE) + 1} 批失败:`, batchError.message);
            // 如果批量插入失败，将这批数据加入错误列表
            chunk.forEach(item => {
              failCount++;
              errorItems.push({
                ...item,
                reason: `批量插入失败: ${batchError.message}`
              });
            });
            successCount -= chunk.length; // 回滚成功计数
          }
        }

        console.log(`批量插入待上架单完成：总共插入 ${successCount} 条记录`);
      }

      // 更新最后记录id
      if (params.length > 0 && params[params.length - 1].id) {
        Process("models.hv3.setting.business.Update", 1, {
          pendingInboundOrderLastRecordID: params[params.length - 1].id,
        });
      }

      return Process(
        "scripts.return.Success",
        {
          successCount,
          failCount,
          errorItems: errorItems.length > 0 ? errorItems : undefined
        },
        `${successCount} 个耗材添加成功，${failCount} 个耗材添加失败`
      );
    } else {
      // 单个记录处理（保持原有逻辑）
      return Process("scripts.return.Error", null, 400, "参数必须是数组格式");
    }
  } catch (e) {
    log.Error("%v", "创建待上架单记录:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function test1() {
  let d = Process("utils.now.datetime");
  console.warn("d:", d);
  let dd = new Date(d);
  console.warn("dd:", dd);
  let ddd = new Date();
  console.warn("ddd:", ddd);
}
// // 更新待上架单记录
function updatePendingInboundOrder(startDate) {
  try {
    // if (!startDate) {
    //   log.Error("%v", "获取待上架入库单未传开始时间");
    //   console.log("获取待上架入库单未传开始时间");
    //   throw new Error("获取待上架入库单未传开始时间");
    // }
    //按第三方接口还是诺浦接口获取
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取上架单");

    if (spdtype == 0) {
      //调用诺诺接口
      let _data = getPendingInboundOrderFromView(startDate);
      if (_data.status === 200) {
        if (_data.data.length > 0) {
          return createPendingInboundOrder(_data.data);
        }
      }
    } else {
      //调用第三方spd接口
      if (!status) {
        throw new Error("获取上架单未配置或未启用");
      }
      const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
      if (!sdCode) {
        throw new Error("未查询到智能柜绑定信息");
      }
      let params = {
        beginDate: startDate || Process("utils.now.datetime"),
        sdCode: sdCode
      };

      const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
      if (response.code == 200) {
        if (response.data.length > 0) {
          return createPendingInboundOrder(response.data);
        }
      }
    }
    return Process("scripts.return.Success", [], "暂无需要新的待上架单数据");
  } catch (e) {
    log.Error("%v", "更新待上架单记录:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// // 获取未上架的待上架单
function getPendingInboundOrder() {
  try {
    // 获取待上架单前需要更新待上架单
    let _data = updatePendingInboundOrder();
    if (_data.status !== 200) {
      throw {
        message: _data.message,
        code: _data.status,
      };
    }

    // 查询所有状态为pending的记录
    const pendingOrders = Process(
      "models.hv3.stock.pending_inbound_order.Get",
      {
        wheres: [{ column: "type", value: "pending" }],
        orders: [{ column: "orderNo", order: "asc" }],
        limit: 200000,
      }
    );

    // 按订单号分组
    const groupedData = pendingOrders.reduce((acc, item) => {
      // 初始化订单分组
      if (!acc[item.orderNo]) {
        acc[item.orderNo] = {
          orderNo: item.orderNo,
          number: 0,
          shelfedNumber: 0,
          children: {},
        };
      }

      // 按耗材名称分组
      const nameKey = item.name;
      if (!acc[item.orderNo].children[nameKey]) {
        acc[item.orderNo].children[nameKey] = {
          name: item.name,
          number: 0,
          shelfedNumber: 0,
          children: [],
        };
      }

      // 添加耗材详细信息
      acc[item.orderNo].children[nameKey].children.push({
        id: item.id,
        name: item.name,
        code: item.code, // 根据需求将订单号作为code
        rfid: item.rfid,
        spec: item.spec,
        batch: item.batch,
        productionDate: new Date(item.productionDate)
          .toISOString()
          .split("T")[0],
        expiryDate: new Date(item.expiryDate).toISOString().split("T")[0],
        manufacturer: "待补充", // 模型中没有该字段，需确认数据来源
        brand: "待补充", // 模型中没有该字段，需确认数据来源
        number: 1, // 默认数量为1
        isShelfed: false, // 默认未上架
      });

      // 更新计数器
      acc[item.orderNo].number++;
      acc[item.orderNo].children[nameKey].number++;

      return acc;
    }, {});

    // 转换数据结构
    const formattedData = Object.values(groupedData).map((order) => ({
      ...order,
      children: Object.values(order.children),
    }));

    return Process(
      "scripts.return.Success",
      formattedData,
      "获取未上架的待上架单成功"
    );
  } catch (e) {
    log.Error("%v", "获取未上架的待上架单:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

function getWarehousingOrderFromSPD(params) {
  try {
    let beginDate = params.beginDate;
    if (!beginDate) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要查询的开始时间"
      );
    }
    let data = Process(
      "scripts.hv3.connect_db.db.getPendingInboundOrder",
      beginDate
    );
    console.log("data", data);
    return Process(
      "scripts.return.Success",
      data,
      "从spd获取上架单成功"
    );
  }
  catch (e) {
    log.Error("%v", "从spd获取上架单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getReturnOrderFromSpd(params) {
  try {
    let startDate = params.lastTime;
    if (!startDate) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要查询的起始时间"
      );
    }
    //判断日期格式是否是2024-05-02 格式，如果不是，就转换成2024-05-02 格式，使用正则表达式判断
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "日期格式不正确，请传入2025-08-02 格式的日期"
      );
    }

    const data = Process(
      "scripts.hv3.connect_db.db.getPendingReturnOrder",
      startDate
    );
    return Process(
      "scripts.return.Success",
      data,
      "从spd获取退库单成功"
    );


  }
  catch (e) {
    log.Error("%v", "从spd获取退库单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 清空待上架表数据
function clearPendingInboundOrder() {
  try {
    Process("models.hv3.stock.pending_inbound_order.DestroyWhere", {});
    return Process(
      "scripts.return.Success",
      "清空待上架表数据成功",
      "清空待上架表数据成功"
    );
  } catch (e) {
    log.Error("%v", "清空待上架表数据失败:" + e.message);

    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}


