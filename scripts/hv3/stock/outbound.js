// 取用， 出库，退库等操作

/*
 *退库相关操作
 */

// 创建退库单 （调一次接口，生成一个出库单记录）
function createReturnOrder(params) {
  try {
    console.log("params", params);
    const { list, type, userID, reason = "", target_location_id = null } = params;
    if (!list || !type || !userID) {
      throw new Error("缺少必要参数");
    }
    // 退库目标位置可选：
    // - 若提供 target_location_id，则作为退库目标位置写入账本；
    // - 若缺省，则默认使用当前库存所在地点。
    let username = "";
    const user = Process("models.admin.user.Get", {
      wheres: [{ column: "id", value: userID }]
    })[0];
    if (!user) {
      throw new Error("用户不存在");
    }
    username = user.name;
    console.log("list", list);
    //list是数组，转换在"rfids":"20001,20002,20003", 逗号分隔
    const arrRfids = list.map(item => item.rfid);
    const rfids = arrRfids.join(",");
    console.log("rfids", rfids);
    // 【性能优化】批量获取所有耗材库存信息，替代逐条查询
    let IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    const inventoryItems = [];
    for (let i = 0; i < arrRfids.length; i += IN_BATCH_SIZE) {
      const chunk = arrRfids.slice(i, i + IN_BATCH_SIZE);
      const part = Process("models.hv3.stock.inventory.Get", {
        wheres: [
          { column: "rfid", value: chunk, op: "in" },
          { column: "status", value: ["inStock", "usedReturn"], op: "in" }
        ],
      }) || [];
      part.forEach((row) => inventoryItems.push(row));
    }
    // 构建 rfid -> inventory 映射，用于检查每个RFID是否存在
    const inventoryMap = new Map(inventoryItems.map(item => [item.rfid, item]));
    // 检查是否所有RFID都有对应的库存记录
    for (const rfid of arrRfids) {
      if (!inventoryMap.has(rfid)) {
        throw new Error(`耗材 ${rfid} 不存在或状态不允许退库，仅支持 inStock/usedReturn`);
      }
    }

    console.log("inventoryItems", inventoryItems);
    if (inventoryItems.length !== list.length) {
      throw new Error("库存表中部分耗材不存在或RFID无效,请检查退库数据，只有在库耗材才退库");
    }
    console.log("inventoryItems", inventoryItems);
    // 准备退库单明细
    let cabinetID = inventoryItems[0].cabinetID;
    const cabinetIDs = [
      ...new Set(inventoryItems.map((item) => item.cabinetID)),
    ];

    if (cabinetIDs.length > 1) {
      cabinetID = cabinetIDs; // 取第一个作为主货柜ID
    }
    // 统一使用服务器时间
    const serverTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    let addData = {
      userID: Number(userID),
      orderType: type === "hasOrder" ? 1 : 2, // 转换为operation.js需要的数字类型
      items: inventoryItems,
      operationType: "return", // 明确操作类型为退库
      cabinetID: cabinetID,
      reason,
      created_at: serverTime,
    };
    console.log("addData", addData);
    // 交互写入：直接写入，失败由上层重试
    {
      // 调用退库日志方法（根据operation.js参数结构调整）
      const result = Process("scripts.hv3.log.operation.addInBoundAndReturnLog", addData);
      if (result.status !== 200) {
        return result; // 直接返回错误响应，不进行后续处理或updat
      }
      const _map = (result && result.data && result.data.detailIdsByRfid) ? result.data.detailIdsByRfid : {};

      // 【性能优化】归档 + 账本 + 删除库存 - 批量处理替代逐条操作
      try {
        const currentTime = serverTime;

      // 1. 准备归档数据和movement数据
      const archiveRecords = [];
      const movementRecords = [];
      const inventoryIdsToDelete = [];
      const logSourceIds = [];

      inventoryItems.forEach((item) => {
        const fromLoc = Number(item.current_location_id || item.operatingRoomID || item.cabinetID || 0) || null;
        const toLoc = (target_location_id != null && String(target_location_id).trim().length > 0)
          ? Number(target_location_id)
          : fromLoc;

        // 归档记录
        archiveRecords.push({
          rfid: item.rfid,
          name: item.name || '',
          code: item.code || '',
          batch: item.batch || '',
          manufacturer: item.manufacturer || '',
          brand: item.brand || '',
          unit: item.unit || '',
          archived_at: currentTime,
          location_from_id: fromLoc,
          location_to_id: toLoc,
          operator_id: Number(userID) || null,
          device_id: null,
          snapshot: JSON.stringify(item)
        });

        // movement记录
        const _src = _map?.[item.rfid] ? `inbound_and_return_detail&${_map[item.rfid]}` : null;
        if (_src) {
          logSourceIds.push(_src);
        }
        movementRecords.push({
          rfid: item.rfid,
          operation_type: 'ReturnSupplier',
          status_from: item.status || 'inStock',
          status_to: 'returnedToSupplier',
          location_from_id: fromLoc,
          location_to_id: toLoc,
          operator_id: Number(userID) || null,
          device_id: null,
          log_source_id: _src
        });

        inventoryIdsToDelete.push(item.id);
      });

      // 2. 批量插入归档记录
      if (archiveRecords.length > 0) {
        const { columns: archiveCols, values: archiveVals } = Process('utils.arr.split', archiveRecords);
        let BATCH_SIZE = 1800;
        try {
          BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', archiveCols.length, BATCH_SIZE);
        } catch (e) { }
        for (let i = 0; i < archiveVals.length; i += BATCH_SIZE) {
          const chunk = archiveVals.slice(i, i + BATCH_SIZE);
          Process('models.hv3.stock.inventory_archive.Insert', archiveCols, chunk);
        }
      }

      // 3. 批量查重movement（一次性获取所有已存在的log_source_id）
      let existingLogSourceIds = new Set();
      if (logSourceIds.length > 0) {
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        const existingMovements = [];
        for (let i = 0; i < logSourceIds.length; i += IN_BATCH_SIZE) {
          const chunk = logSourceIds.slice(i, i + IN_BATCH_SIZE);
          const part = Process('models.hv3.stock.stock_movement.Get', {
            select: ['log_source_id'],
            wheres: [{ column: 'log_source_id', value: chunk, op: 'in' }]
          }) || [];
          part.forEach((m) => existingMovements.push(m));
        }
        existingLogSourceIds = new Set(existingMovements.map(m => m.log_source_id));
      }

      // 4. 过滤掉已存在的movement，批量插入新的
      const newMovements = movementRecords.filter(m =>
        !m.log_source_id || !existingLogSourceIds.has(m.log_source_id)
      );
      if (newMovements.length > 0) {
        const { columns: moveCols, values: moveVals } = Process('utils.arr.split', newMovements);
        let BATCH_SIZE = 1800;
        try {
          BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', moveCols.length, BATCH_SIZE);
        } catch (e) { }
        for (let i = 0; i < moveVals.length; i += BATCH_SIZE) {
          const chunk = moveVals.slice(i, i + BATCH_SIZE);
          Process('models.hv3.stock.stock_movement.Insert', moveCols, chunk);
        }
      }

      // 5. 批量删除库存记录
      if (inventoryIdsToDelete.length > 0) {
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        for (let i = 0; i < inventoryIdsToDelete.length; i += IN_BATCH_SIZE) {
          const chunk = inventoryIdsToDelete.slice(i, i + IN_BATCH_SIZE);
          Process('models.hv3.stock.inventory.DeleteWhere', {
            wheres: [{ column: 'id', value: chunk, op: 'in' }]
          });
        }
      }
      } catch (e) {
        log.Error('退库归档/账本批量写入失败: %v', e.message);
      }

    //向spd提交无单退库记录（根据业务策略关闭）
    if (type != "hasOrder") {
      try {
        const cfg = Process("models.hv3.setting.business.Get", {})[0] || {};
        const disabled = (cfg.disableNoOrderSpdPush === true) || (cfg.disableNoOrderSpdPush === 1) || (cfg.disableNoOrderSpdPush === "true");
        if (disabled || cfg.disableNoOrderSpdPush === undefined) {
          log.Info("%v", "无单退库SPD推送已关闭，跳过外部上报");
        } else {
          log.Info("%v", "无单退库SPD推送开关为开启，但根据策略当前不推送（占位）");
        }
      } catch (e) {
        log.Error("无单退库SPD推送关闭检查异常:%v", e.message);
      }
    }
      return Process(
        "scripts.return.Success",
        `退库单号 ${result.data.orderNo} ,退库耗材数量 ${inventoryItems.length}`,
        "退库单创建成功"
      );
    }
  } catch (e) {
    log.Error("%v", "创建退库单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function wzh() {
  let list = ["s1", "s2", "s3"];
  let str = list.join(",")
  console.log(str);
}
// 生成退库单号（TK前缀 + 年月日时分秒）
function generateReturnOrderNo() {
  const prefix = "TK";
  const now = new Date();
  return prefix + now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

// 获取退库/入库单列表（分页）
function getInboundOrReturnOrder(params) {
  try {
    const {
      page = 1,
      pagesize = 10,
      userID,
      orderNo,
      type,
      cabinetID,
      returnReason = undefined,
      date,
      code,
      name,
      operationType,
    } = params;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.max(1, parseInt(pagesize, 10) || 10);
    const offset = (pageNum - 1) * pageSize;

    const query = new Query("default");

    const orderWhere = [];
    const orderArgs = [];
    const detailWhere = [];
    const detailArgs = [];

    if (userID) {
      orderWhere.push(" AND o.userID = ?");
      orderArgs.push(Number(userID));
    }
    if (operationType) {
      orderWhere.push(" AND o.operationType = ?");
      orderArgs.push(String(operationType));
    }
    if (orderNo) {
      orderWhere.push(" AND o.orderNo LIKE ?");
      orderArgs.push(`%${orderNo}%`);
    }
    if (type) {
      orderWhere.push(" AND o.orderType = ?");
      orderArgs.push(String(type));
    }
    if (cabinetID) {
      orderWhere.push(" AND o.cabinetID = ?");
      orderArgs.push(Number(cabinetID));
    }
    if (returnReason) {
      orderWhere.push(" AND o.reason LIKE ?");
      orderArgs.push(`%${returnReason}%`);
    }
    if (name) {
      detailWhere.push(" AND d.name LIKE ?");
      detailArgs.push(`%${name}%`);
    }
    if (code) {
      detailWhere.push(" AND d.code = ?");
      detailArgs.push(String(code));
    }
    if (date && date.length === 2) {
      // 确保日期数组中的日期是有效的
      if (isNaN(Date.parse(date[0])) || isNaN(Date.parse(date[1]))) {
        throw new Error("日期参数异常,格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss");
      }
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const datePattern = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/;
      if (!datePattern.test(date[0]) || !datePattern.test(date[1])) {
        throw new Error("日期参数异常,格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss");
      }
      // 如果只有日期没有时间，补充默认时间
      const startTime = date[0].includes(" ") ? date[0] : `${date[0]} 00:00:00`;
      const endTime = date[1].includes(" ") ? date[1] : `${date[1]} 23:59:59`;
      detailWhere.push(" AND d.created_at BETWEEN ? AND ?");
      detailArgs.push(startTime, endTime);
    }

    const baseCte = `WITH filtered AS (
      SELECT o.id
      FROM inboundAndReturnOrder o
      WHERE 1=1${orderWhere.join("")}
        AND EXISTS (
          SELECT 1
          FROM inboundAndReturnDetail d
          WHERE d.inboundOutboundOrderID = o.id${detailWhere.join("")}
        )
    )`;

    const baseArgs = [...orderArgs, ...detailArgs];

    // total
    const totalRow = query.Get({
      sql: {
        stmt: `${baseCte} SELECT COUNT(*) as total FROM filtered`,
        args: baseArgs
      }
    })?.[0];
    const total = Number(totalRow?.total || 0);

    if (total === 0) {
      return Process(
        "scripts.return.Success",
        { page: pageNum, pagesize: pageSize, total: 0, items: [] },
        "查询成功"
      );
    }

    // page items
    const orderData = query.Get({
      sql: {
        stmt: `${baseCte}
          SELECT o.*, u.name as userName, c.name as cabName
          FROM inboundAndReturnOrder o
          JOIN filtered f ON f.id = o.id
          LEFT JOIN admin_user u ON o.userID = u.id
          LEFT JOIN Cabinet c ON o.cabinetID = c.id
          ORDER BY o.created_at DESC
          LIMIT ? OFFSET ?`,
        args: [...baseArgs, pageSize, offset]
      }
    }) || [];

    const data = {
      page: pageNum,
      pagesize: pageSize,
      total: total,
      items: orderData.map((item) => {
        return {
          id: item.id,
          orderNo: item.orderNo || "",
          userID: item.userID || 0,
          time: item.created_at || "",
          orderType: item.orderType || "",
          number: item.number,
          cabinetID: Number(item.cabinetID) || 0,
          reason: item.reason || "",
          cabinet: {
            name: item.cabName || "",
          },
          user: {
            name: item.userName || "",
          },
        };
      }),
    };

    return Process("scripts.return.Success", data, "查询成功");
  } catch (e) {
    log.Error("获取退库单列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

function searchInboundOrReturnOrderByCodeAndName(
  name,
  code,
  page,
  pagesize,
  searchQuery
) {
  try {
    const query = searchQuery;
    query.withs = {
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
      detail: {
        query: {
          select: ["id", "name", "code"],
          wheres: [],
          limit: 1,
        },
      },
    };
    if (name) {
      query.withs.detail.query.wheres.push({
        column: "name",
        value: name,
        op: "match",
      });
    }
    if (code) {
      query.withs.detail.query.wheres.push({
        column: "code",
        value: code,
        op: "match",
      });
    }

    const _rs = Process(
      "models.hv3.log.inbound_and_return_order.Paginate",
      query,
      page,
      pagesize + 9
    );

    // 过滤掉没有detail的项
    _rs.data = _rs.data.filter((item) => item.detail && item.detail.length > 0);
    return _rs;
  } catch (e) {
    log.Error("%v", "搜索入库/退库单失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 获取退库/入库单详情（根据ID）
function getInboundOrReturnOrderDetail(ID) {
  try {
    const order = Process("models.hv3.log.inbound_and_return_detail.Get", {
      wheres: [{ column: "inboundOutboundOrderID", value: ID }],
      withs: {
        cabinet: {
          query: {
            select: ["name"],
          },
        },
      },
      limit: 100000,
    });

    return Process("scripts.return.Success", order, "请求成功");
  } catch (e) {
    log.Error("%v", "获取退库单详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/** 获取取用记录列表（分页）
 *
 * @param.page {number} 页码
 * @param.pagesize {number} 每页数量
 * @param.userID {number} 用户ID
 * @param.date {Array} 日期范围，格式为 [startDate, endDate]
 * @param.recordOrderNumber {string} 记录单编号
 * @param.cabinetId {number} 货柜ID
 * @returns
 */
function getTakeOrder(params) {
  try {
    const { page = 1, pagesize = 10 } = params;

    const query = buildTakeOrderQuery(params);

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

// 构建取用记录查询条件（供列表和导出复用）
function buildTakeOrderQuery(params) {
  const { userID, date, recordOrderNumber, cabinetId } = params || {};

  const query = {
    wheres: [{ column: "isTake", value: 1 }],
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

  return query;
}

/** 根据ID 获取取用详情
 * @param.ID {number} 取用/归还单ID
 * @param.type {string} 类型，取值为'take'或'return'
 * @returns
 */
function getTakeOrderDetail(ID, type) {
  console.log("ID", ID, "type", type);
  if (!ID) {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "请传入要查询的取用/归还单ID,当前ID=" + ID
    );
  }
  if (!type || (type !== "return" && type !== "take")) {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "参数type只支持take或return:当前type=" + type
    );
  }
  try {
    const query = new Query("default");
    const details = query.Get({
      sql: {
        stmt: "SELECT * FROM TakeAndReturnLogDetail WHERE operationRecordId = ? and type=? ",
        args: [ID, type],
      },
    });
    console.log("details", details);
    const data = details.map((item) => {
      return {
        id: item.id,
        rfid: item.rfid || "",
        name: item.name || "",
        code: item.code || "",
        brand: item.brand || "",
        spec: item.spec || "",
        manufacturer: item.manufacturer || "",
        unit: item.unit || "",
        batch: item.batch || "",
        number: item.number || 0,
        created_at: item.created_at || ""
      };
    });

    // 追加：补充每条取用明细的“目的术间名称”
    let enriched = data;
    try {
      const detailIds = data.map((d) => d.id).filter((id) => id !== null && id !== undefined);
      if (detailIds.length > 0) {
        // 1. 查询与明细关联的库存流转记录（取用）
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
                { column: "operation_type", value: "Take" },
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

        // 2. 收集目标位置ID，批量查询地点名称
        const locationIds = Array.from(
          new Set(
            movements
              .map((m) => m.location_to_id)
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

        // 3. 为每条明细注入目的术间名称
        enriched = data.map((item) => {
          const key = `take_and_return_detail&${item.id}`;
          const mv = movementMap[key];
          const locId = mv && mv.location_to_id != null ? mv.location_to_id : null;
          const targetOperatingRoomName = locId != null && locationMap[locId] ? locationMap[locId] : "";
          return {
            ...item,
            targetOperatingRoomName
          };
        });
      }
    } catch (e) {
      log.Error("%v", "获取取用明细目的术间信息失败:" + e.message);
    }

    return Process("scripts.return.Success", enriched, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 公共查询条件构建器
function buildBaseQuery(operationType, params) {
  const { userID, orderNo, type, returnReason, date } = params;
  const query = {
    wheres: [{ column: "operationType", value: operationType }],
    orders: [{ column: "created_at", option: "desc" }],
    withs: {
      user: { select: ["name"] },
      cabinet: { select: ["name"] },
    },
  };

  // 动态添加过滤条件
  [
    {
      param: orderNo,
      clause: { column: "orderNo", value: orderNo, op: "match" },
    },
    { param: userID, clause: { column: "userID", value: userID } },
    { param: type, clause: { column: "orderType", value: type } },
    {
      param: returnReason,
      clause: { column: "reason", value: returnReason, op: "match" },
    },
  ].forEach(({ param, clause }) => {
    if (param !== undefined && param !== "") query.wheres.push(clause);
  });

  // 处理日期范围 - 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
  if (date?.length === 2) {
    const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
    const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
    query.wheres.push(
      { column: "created_at", value: startTime, op: "gt" },
      { column: "created_at", value: endTime, op: "lt" }
    );
  }

  return query;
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
