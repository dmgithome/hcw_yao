// 取用， 出库，退库等操作

/*
 *退库相关操作
 */

// 创建退库单 （调一次接口，生成一个出库单记录）
function createReturnOrder(params) { return submitSupplier(params); }
// No external calls. Validate the pending order, archive the actual stock row,
// add all journal entries and finish the order in the same SQLite statement.
function submitSupplier(params) {
  try {
    const tagged = params.type==="hasOrder";
    const items = params.items || params.list;
    if (!Array.isArray(items) || !items.length || !params.userID ||
        (tagged ? !params.orderNo : params.type!=="noOrder" || params.orderNo))
      return Process("scripts.return.Error",null,400,"退库单参数不完整");
    const tags=items.map(it=>String(it.rfid || "").trim());
    if (tags.some(x=>!x) || new Set(tags).size!==tags.length)
      return Process("scripts.return.Error",null,400,"退库标签为空或重复");
    const no=Process("scripts.hv3.log.operation.generateOrderNo","return");
    const stamp=Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const dest=params.target_location_id?Number(params.target_location_id):null;
    if(dest!==null && (!Number.isInteger(dest) || dest<=0)) throw new Error("退库目标错误");
    new Query("default").Run({sql:{
      stmt:"INSERT INTO legacy_supplier(tags,actor,doc,source,reason,dest,stamp) VALUES(?,?,?,?,?,?,?)",
      args:[JSON.stringify(tags),Number(params.userID),no,tagged?String(params.orderNo):null,
            params.reason||null,dest,stamp]}});
    return Process("scripts.return.Success",tagged?"退库操作成功":"退库单号 "+no+" ,退库耗材数量 "+tags.length,"退库单创建成功");
  } catch(e) {
    return Process("scripts.return.Error",null,409,"退库未确认，请核实待办和库存");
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
