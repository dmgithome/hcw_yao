// 取用， 出库，退库等操作

// 通用导出工具（内联版本）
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
    // 退库目标位置必须提供（与 hasOrderOutbound 一致）
    if (!target_location_id || String(target_location_id).trim().length === 0) {
      throw new Error("缺少必要参数：target_location_id");
    }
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
    // 获取所有耗材库存信息
    let inventoryItems=[];
    arrRfids.forEach((rfid) => {
      const inventory = Process("models.hv3.stock.inventory.Get", {
        wheres: [
          { column: "rfid", value: rfid },
          { column: "status", value: ["inStock", "usedReturn"], op: "in" }
        ],
      })[0];
      if (!inventory) {
        throw new Error(`耗材 ${rfid} 不存在或状态不允许退库，仅支持 inStock/usedReturn`);
      }
      inventoryItems.push(inventory);
    });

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
    let addData = {
      userID: Number(userID),
      orderType: type === "hasOrder" ? 1 : 2, // 转换为operation.js需要的数字类型
      items: inventoryItems,
      operationType: "return", // 明确操作类型为退库
      cabinetID: cabinetID,
      reason,
      created_at: params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
    };
    console.log("addData", addData);
    // 调用退库日志方法（根据operation.js参数结构调整）
    const result = Process("scripts.hv3.log.operation.addInBoundAndReturnLog", addData);
    if (result.status !== 200) {
      return result; // 直接返回错误响应，不进行后续处理或updat
    }
    const _map = (result && result.data && result.data.detailIdsByRfid) ? result.data.detailIdsByRfid : {};

    // 归档 + 账本 + 删除库存
    inventoryItems.forEach((item) => {
      try {
        // 写入归档快照
          Process('models.hv3.stock.inventory_archive.Create', {
            rfid: item.rfid,
            name: item.name || '',
            code: item.code || '',
            batch: item.batch || '',
            manufacturer: item.manufacturer || '',
            brand: item.brand || '',
            unit: item.unit || '',
            archived_at: params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
          location_from_id: Number(item.current_location_id || item.operatingRoomID || item.cabinetID || 0) || null,
          location_to_id: target_location_id ? Number(target_location_id) : null,
          operator_id: Number(userID) || null,
          device_id: null,
          snapshot: JSON.stringify(item)
          })
          // 写 movement
          const _src = _map?.[item.rfid] ? `inbound_and_return_detail&${_map[item.rfid]}` : null;
          if (_src) {
            const existed = Process('models.hv3.stock.stock_movement.Get', { wheres: [{ column: 'log_source_id', value: _src }], limit: 1 })[0];
            if (existed) return;
          }
          Process('models.hv3.stock.stock_movement.Create', {
            rfid: item.rfid,
            operation_type: 'ReturnSupplier',
            status_from: item.status || 'inStock',
            status_to: 'returnedToSupplier',
            location_from_id: Number(item.current_location_id || item.operatingRoomID || item.cabinetID || 0) || null,
            location_to_id: target_location_id ? Number(target_location_id) : null,
            operator_id: Number(userID) || null,
            device_id: null,
            log_source_id: _src
          })
      } catch (e) {
        log.Error('退库归档/账本写入失败: %v', e.message)
      }
      // 删除库存记录
      Process("models.hv3.stock.inventory.Destroy", item.id);
    });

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
    const query = new Query("default");
    let wheres = "";
    if (userID) {
      wheres += ` AND b.userID = ${userID}`;
    }
    if (operationType) {
      wheres += ` AND b.operationType = '${operationType}'`;
    }
    if (orderNo) {
      wheres += ` AND b.orderNo LIKE '%${orderNo}%'`;
    }
    if (type) {
      wheres += ` AND b.orderType = '${type}'`;
    }
    if (cabinetID) {
      wheres += ` AND b.cabinetID = ${cabinetID}`;
    }
    if (returnReason) {
      wheres += ` AND b.reason like '%${returnReason}%'`;
    }
    if (name) {
      wheres += ` AND a.name LIKE '%${name}%'`;
    }
    if (code) {
      wheres += ` AND a.code = '${code}'`;
    }
    if (date && date.length === 2) {
      // 确保日期数组中的日期是有效的
      if (isNaN(Date.parse(date[0])) || isNaN(Date.parse(date[1]))) {
        throw new Error("日期参数异常,格式应为 YYYY-MM-DD");
      }
      //确保格式正确
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date[0]) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date[1])
      ) {
        throw new Error("日期参数异常,格式应为 YYYY-MM-DD");
      }
      wheres += ` AND a.created_at BETWEEN '${date[0]} 00:00:00' AND '${date[1]} 23:59:59'`;
    }

    let sql = `select a.id,b.orderNo,b.userID,u.name as userName,c.name as cabName,b.cabinetID,b.orderType,b.reason,a.created_at from inboundAndReturnDetail a 
    left join inboundAndReturnOrder b on a.inboundOutboundOrderID = b.id 
    left join admin_user u on b.userID = u.id 
    left join Cabinet c on b.cabinetID = c.id 
    where 1=1 ${wheres} order by a.created_at desc `;
    console.log("sql:", sql);
    const list = query.Get({
      sql: { stmt: sql, args: [] },
    });
    if (list.length === 0) {
      return Process(
        "scripts.return.Success",
        { page, pagesize, total: 0, items: [] },
        "查询成功"
      );
    }
    if (list.length == 0) {
      return Process(
        "scripts.return.Success",
        { page, pagesize, total: 0, items: [] },
        "查询成功"
      );
    }
    const orderNoSet = new Set(list.map((item) => item.orderNo + ""));
    console.log("orderNoSet:", orderNoSet);
    if (orderNoSet.size === 0) {
      return Process("scripts.return.Success", data, "查询成功");
    }
    const orderNumbers = Array.from(orderNoSet)
      .map((v) => `'${v}'`)
      .join(",");
    sql = `select a.*,u.name as userName,c.name as cabName from inboundAndReturnOrder a 
    left join admin_user u on a.userID = u.id 
    left join Cabinet c on a.cabinetID = c.id 
    where a.orderNo in (${orderNumbers})  
    order by a.created_at desc `;

    const orderData = query.Get({
      sql: { stmt: sql, args: [] },
    });

    const paginate = paginateResults(orderData, page, pagesize);

    const data = {
      page: paginate.page,
      pagesize: paginate.pagesize,
      total: paginate.total,
      items: paginate.items.map((item) => {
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

  return query;
}

// 导出取用记录列表为 Excel
function exportTakeOrder(params) {
  try {
    const query = buildTakeOrderQuery(params || {});

    return exportTableExcel(
      "hv3.log.take_and_return",
      query,
      "取用记录",
      50000,
      2000
    );
  } catch (e) {
    log.Error("%v", "导出取用记录失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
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
        const movements =
          Process("models.hv3.stock.stock_movement.Get", {
            wheres: [
              { column: "operation_type", value: "Take" },
              { column: "log_source_id", value: logSourceIds, op: "in" }
            ]
          }) || [];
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

  // 处理日期范围
  if (date?.length === 2) {
    const [start, end] = date.sort();
    query.wheres.push(
      { column: "created_at", value: `${start} 00:00:00`, op: "gt" },
      { column: "created_at", value: `${end} 23:59:59`, op: "lt" }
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
