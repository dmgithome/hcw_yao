
// 检测库存表中关联的字典ID（优化版本：分批处理，避免一次性加载全量数据）
function checkDictionaryID() {
  try {
    console.log("开始检测库存表中关联的字典ID...");
    const startTime = new Date();

    // 【性能优化】分批处理配置
    const BATCH_SIZE = 5000; // 每批处理5000条
    const MAX_TOTAL = 100000; // 最大处理总量限制
    let lastId = 0;
    let totalProcessed = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    const failedCodes = new Set();

    // 预加载字典映射表（字典数量通常不大）
    const dictionaries = Process("models.hv3.dictionary.all.Get", {
      select: ["id", "subCode"],
      limit: 100000,
    }) || [];
    const dictMap = new Map();
    dictionaries.forEach(d => {
      if (d.subCode && d.id) {
        dictMap.set(d.subCode, d.id);
      }
    });
    console.log(`字典映射表已加载，共 ${dictMap.size} 条`);

    // 分批游标查询并处理
    while (totalProcessed < MAX_TOTAL) {
      const batch = Process("models.hv3.stock.inventory.Get", {
        select: ["id", "code", "dictionaryID"],
        wheres: [
          { column: "status", value: "inStock" },
          { column: "id", value: lastId, op: "gt" }
        ],
        orders: [{ column: "id", option: "asc" }],
        limit: BATCH_SIZE,
      }) || [];

      if (batch.length === 0) {
        console.log("已处理完所有数据");
        break;
      }

      console.log(`正在处理第 ${Math.floor(totalProcessed / BATCH_SIZE) + 1} 批，本批 ${batch.length} 条`);

      const toUpdate = [];
      for (const item of batch) {
        if (!item.code) {
          totalSkipped++;
          continue;
        }
        if (!item.dictionaryID || item.dictionaryID === 0 || item.dictionaryID === null) {
          const dictId = dictMap.get(item.code);
          if (dictId) {
            toUpdate.push([item.id, dictId]);
          } else {
            failedCodes.add(item.code);
          }
        } else {
          totalSkipped++;
        }
      }

      // 批量更新本批次
      for (const [id, dictionaryID] of toUpdate) {
        try {
          Process("models.hv3.stock.inventory.Update", id, { dictionaryID });
          totalUpdated++;
        } catch (e) {
          console.error(`更新记录失败 ID:${id}`, e.message);
        }
      }

      lastId = batch[batch.length - 1].id;
      totalProcessed += batch.length;

      // 如果本批不满，说明已到末尾
      if (batch.length < BATCH_SIZE) {
        break;
      }
    }

    const endTime = new Date();
    const processingTime = (endTime - startTime) / 1000;

    console.log(`字典ID检测完成: 处理${totalProcessed}条记录，更新${totalUpdated}条，失败${failedCodes.size}个编码，跳过${totalSkipped}条，耗时${processingTime}秒`);

    return Process(
      "scripts.return.Success",
      {
        total: totalProcessed,
        updated: totalUpdated,
        failed: failedCodes.size,
        skipped: totalSkipped,
        failedCodes: Array.from(failedCodes).slice(0, 20),
        processingTime: processingTime
      },
      "字典ID检测完成"
    );
  } catch (e) {
    console.error("检测库存表中关联的字典ID失败:", e.message);
    log.Error("%v", "检测库存表中关联的字典ID失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 更新耗材效期状态（优化版本：分批游标处理，避免一次性加载全量数据）
function updateExpiryStatus() {
  try {
    console.log("开始更新耗材效期状态...");
    const startTime = new Date();

    // 【性能优化】分批处理配置
    const BATCH_SIZE = 5000; // 每批处理5000条
    const MAX_TOTAL = 100000; // 最大处理总量限制
    let lastId = 0;
    let totalProcessed = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let totalUnchanged = 0;
    let expiredCount = 0;
    let nearExpiryCount = 0;
    let normalCount = 0;

    // 预加载配置（通常数据量小）
    const expireWarnings = Process("models.hv3.setting.expire.Get", {
      select: ["code", "expiryWarningTime"],
      limit: 100000,
    }) || [];
    const businessSetting = (Process("models.hv3.setting.business.Get", {
      select: ["expiryWarningDefaultValue"],
      limit: 1,
    }) || [])[0];

    const expireWarningMap = new Map();
    expireWarnings.forEach(config => {
      if (config.code && config.expiryWarningTime) {
        expireWarningMap.set(config.code, parseInt(config.expiryWarningTime));
      }
    });
    const defaultWarningDays = businessSetting?.expiryWarningDefaultValue || 30;
    const nowTime = new Date().getTime();

    // 分批游标查询并处理
    while (totalProcessed < MAX_TOTAL) {
      const batch = Process("models.hv3.stock.inventory.Get", {
        select: ["id", "code", "expiryDate", "expiryStatus", "nearExpiryDays"],
        wheres: [
          { column: "status", value: "inStock" },
          { column: "id", value: lastId, op: "gt" }
        ],
        orders: [{ column: "id", option: "asc" }],
        limit: BATCH_SIZE,
      }) || [];

      if (batch.length === 0) {
        console.log("已处理完所有数据");
        break;
      }

      console.log(`正在处理第 ${Math.floor(totalProcessed / BATCH_SIZE) + 1} 批，本批 ${batch.length} 条`);

      // 处理本批次
      for (const item of batch) {
        // 跳过无效效期数据
        if (!item.expiryDate || item.expiryDate === '' ||
            item.expiryDate === '0000-00-00' || item.expiryDate === '1900-01-01') {
          totalSkipped++;
          continue;
        }

        const expiryTime = new Date(item.expiryDate).getTime();
        if (isNaN(expiryTime)) {
          totalSkipped++;
          continue;
        }

        const warningDays = expireWarningMap.get(item.code) || defaultWarningDays;
        const daysRemaining = Math.ceil((expiryTime - nowTime) / (1000 * 3600 * 24));

        let newStatus = "normal";
        if (daysRemaining < 0) {
          newStatus = "expired";
        } else if (daysRemaining <= warningDays) {
          newStatus = "nearExpiry";
        }

        // 只更新有变化的记录
        if (item.expiryStatus !== newStatus || item.nearExpiryDays !== daysRemaining) {
          try {
            Process("models.hv3.stock.inventory.Update", item.id, {
              expiryStatus: newStatus,
              nearExpiryDays: daysRemaining
            });
            totalUpdated++;
            if (newStatus === "expired") expiredCount++;
            else if (newStatus === "nearExpiry") nearExpiryCount++;
            else normalCount++;
          } catch (e) {
            console.error(`更新记录失败 ID:${item.id}`, e.message);
          }
        } else {
          totalUnchanged++;
        }
      }

      lastId = batch[batch.length - 1].id;
      totalProcessed += batch.length;

      if (batch.length < BATCH_SIZE) {
        break;
      }
    }

    const endTime = new Date();
    const processingTime = (endTime - startTime) / 1000;

    console.log(`效期状态更新完成: 处理${totalProcessed}条，更新${totalUpdated}条，跳过${totalSkipped}条，耗时${processingTime}秒`);

    return Process(
      "scripts.return.Success",
      {
        updated: totalUpdated,
        total: totalProcessed,
        expired: expiredCount,
        nearExpiry: nearExpiryCount,
        normal: normalCount,
        unchanged: totalUnchanged,
        skipped: totalSkipped,
        processingTime: processingTime
      },
      "效期状态更新成功"
    );
  } catch (e) {
    console.error("更新耗材效期状态失败:", e.message);
    log.Error("%v", "更新耗材效期状态失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 批量更新效期状态的辅助函数（保留兼容）
function batchUpdateExpiryStatus(updates, columns, batchSize, statusType) {
  let successCount = 0;

  for (let i = 0; i < updates.length; i += batchSize) {
    const batch = updates.slice(i, i + batchSize);

    try {
      for (let j = 0; j < batch.length; j++) {
        const update = batch[j];
        try {
          Process("models.hv3.stock.inventory.Update", update[0], {
            expiryStatus: update[1],
            nearExpiryDays: update[2]
          });
          successCount++;
        } catch (singleError) {
          console.error(`更新单条记录失败 ID:${update[0]}`, singleError.message);
        }
      }
      console.log(`批量更新${statusType}商品第 ${Math.floor(i / batchSize) + 1} 批：${batch.length} 条记录完成`);
    } catch (batchError) {
      console.error(`批量更新${statusType}商品第 ${Math.floor(i / batchSize) + 1} 批失败:`, batchError.message);
    }
  }

  console.log(`${statusType}商品更新完成：总共更新 ${successCount} 条记录`);
  return successCount;
}

// 优化后的库存查询方法
function getStock(params) {
  try {
    // 参数校验增强
    if (!params.searchType) {
      throw new Error("缺少必要参数：searchType");
    }
    if (
      !params.page ||
      params.page < 1 ||
      !params.pagesize ||
      params.pagesize < 1
    ) {
      throw new Error("分页参数异常");
    }
    // 必传：库存状态集合
    if (!Array.isArray(params.statusList) || params.statusList.length === 0) {
      return Process("scripts.return.Error", null, 400, "statusList is required");
    }

    // 统一构建查询条件
    const { wheres, withs } = buildQueryConditions(params);
    //console.log("查询条件:", wheres, withs);
    // 分页参数标准化
    const page = Math.max(1, parseInt(params.page));
    const pagesize = Math.min(1000, parseInt(params.pagesize));
    // 库存表查询
    let inventoryData = Process("models.hv3.stock.inventory.Get", {
      wheres,
      withs,
      limit: 200000,
    });
    // 计算耗材状态（正常/效期预警/SPD系统已停用）
    inventoryData.forEach((item) => {
      item.type = generateType(item); // 中文文本：正常/效期预警/SPD系统已停用
    });

    // 若提交了耗材状态筛选（type），在脚本层做一次精确过滤，确保与业务口径一致
    if (params.type) {
      const t = String(params.type);
      inventoryData = inventoryData.filter(it => {
        if (t === 'stop') return it.type === 'SPD系统已停用';
        if (t === 'nearExpiry') return it.type === '效期预警' || it.type === '已过期';
        if (t === 'normal') return it.type === '正常';
        return true;
      });
    }

    // 地点名称贴合
    try {
      const locIds = Array.from(new Set((inventoryData || []).map(it => it.current_location_id).filter(Boolean)));
      if (locIds.length) {
        const locations = Process("models.hv3.stock.locations.Get", {
          select: ["id", "name"],
          wheres: [{ column: "id", value: locIds, op: "in" }],
          limit: locIds.length
        });
        const locMap = new Map((locations || []).map(l => [String(l.id), l.name]));
        inventoryData.forEach(it => { it.locationName = locMap.get(String(it.current_location_id)) || ""; });
      } else {
        inventoryData.forEach(it => { it.locationName = ""; });
      }
    } catch (_) {
      // 保底不影响主流程
      inventoryData.forEach(it => { it.locationName = it.locationName || ""; });
    }
    //console.log("库存表查询结果:", inventoryData);
    let list = [];
    if (params.searchType.toLowerCase() == "code") {
      // 子码查询（按地点+状态+code 聚合）
      list = groupByCabinetAndCode(inventoryData, "code");
    } else if (params.searchType.toLowerCase() == "batch") {
      // 批次查询（按地点+状态+code+batch 聚合）
      list = groupByCabinetAndCode(inventoryData, "batch");
    } else if (params.searchType.toLowerCase() == "rfid") {
      // RFID查询，rifd不需要分组
      list = inventoryData;
    } else {
      return Process("scripts.return.Error", null, 500, "搜索类型错误");
    }
    if (!params.orderbyName || !params.orderbyDirection) {
      return Process("scripts.return.Error", null, 500, "排序参数不能为空");
    }
    if (
      !Array.isArray(params.orderbyName) ||
      !Array.isArray(params.orderbyDirection)
    ) {
      return Process("scripts.return.Error", null, 500, "排序参数必需是数组");
    }
    if (params.orderbyName.length != params.orderbyDirection.length) {
      return Process("scripts.return.Error", null, 500, "排序参数长度不一致");
    }
    // 调用排序方法
    const orderbyName = params.orderbyName || [];
    const orderbyDirection = params.orderbyDirection.map((item) => {
      return item == 0 ? "asc" : "desc";
    });

    sortByArrFields(list, orderbyName, orderbyDirection);
    const data = paginateResults(list, page, pagesize);
    return Process("scripts.return.Success", data, "库存查询成功");
  } catch (e) {
    log.Error("库存查询失败 | 参数: %j | 错误: %v", params, e.stack);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 耗材屋- 查询所有耗材信息
function getAllConsumables(params) {
  try {
    let { page, pagesize } = params;

    if (!params.page || params.page < 1 || !params.pagesize || params.pagesize < 1) {
      throw new Error("分页参数异常");
    }
    // 仅拉取有效库存：inStock / taken / usedReturn，排除 consumed
    const consumables = Process("models.hv3.stock.inventory.Paginate", {
      wheres: [
        { column: "status", value: ["inStock", "taken", "usedReturn"], op: "in" },
      ],
      withs: {
        operatingRoom: { select: ["name"] }, // 关联查询
      }
    }, page, pagesize);

    // 优化点2：批量获取所有RFID
    const rfids = consumables.data.map(c => c.rfid).filter(Boolean);

    // 优化点3：一次性获取所有最后操作记录
    const allLastRecords = Process("models.hv3.log.take_and_return_detail.Get", {
      select: ["rfid", "created_at", "operationRecordId"],
      wheres: [{ column: "rfid", value: rfids, op: "in" }],
      groupby: ["rfid"],  // 按RFID分组获取最后一条
      withs: {
        operationRecord:
        {
          query: {
            select: ["operatorId"],  // 关联查询
          }
        }  // 关联查询
      },
      orderby: [["created_at", "desc"]],
      limit: rfids.length
    });

    // 优化点4：批量获取用户信息
    const operatorIds = allLastRecords.map(r => r?.operationRecord?.operatorId).filter(Boolean);
    const users = Process("models.admin.user.Get", {
      select: ["id", "name"],
      wheres: [{ column: "id", value: operatorIds, op: "in" }]
    });
    const userMap = new Map(users.map(u => [u.id, u.name]));

    // 优化点5：使用Map结构加速查找
    const recordMap = new Map();
    allLastRecords.forEach(r => recordMap.set(r.rfid, {
      time: r.created_at,
      operator: userMap.get(r?.operationRecord?.operatorId)
    }));

    // 构建最终结果
    const consumableList = consumables.data.map(consumable => ({
      ...consumable,
      lastOperationTime: recordMap.get(consumable.rfid)?.time,
      lastOperator: recordMap.get(consumable.rfid)?.operator || "未知"
    }));

    consumables.data = consumableList;

    return Process("scripts.return.Success", consumables, "查询所有耗材信息成功");
  } catch (e) {
    log.Error("查询所有耗材信息失败 | 错误: %v", e.stack);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 测试
function testGetAllConsumables() {
  return getAllConsumables({ page: 1, pagesize: 10 });
}

// 新增查询条件构建函数 
function buildQueryConditions(params) {
  const wheres = [];
  // 库存状态（必传）
  if (Array.isArray(params.statusList) && params.statusList.length) {
    wheres.push({ column: "status", value: params.statusList, op: "in" });
  }
  // 地点过滤（可选）
  if (Array.isArray(params.locationIdList) && params.locationIdList.length) {
    wheres.push({ column: "current_location_id", value: params.locationIdList, op: "in" });
  }
  const queryFields = {
    rfid: { op: "match" },
    code: { op: "match" },
    name: { op: "match" },
    spec: { op: "match" },
    brand: { op: "match" },
    batch: { op: "match" },
    manufacturer: { op: "match" },
  };

  //   // 动态构建查询条件
  Object.entries(queryFields).forEach(([field, { op }]) => {
    if (params[field]) {
      wheres.push({ column: field, value: params[field], op });
    }
  });

  // 效期查询条件优化
  if (params.expiryDateRange) {
    wheres.push({
      column: "nearExpiryDays",
      value: params.expiryDateRange,
      op: "le",
    });
  }
  // 耗材状态（normal/nearExpiry/stop）运行时筛选：
  // 优先尽量下推到 DB 条件（dictionaryStatus 与 expiryStatus）
  if (params.type) {
    const t = String(params.type);
    if (t === "stop") {
      // SPD 停用
      wheres.push({ column: "dictionary.dictionaryStatus", value: "stop", op: "eq" });
    } else if (t === "nearExpiry") {
      // 近效期或已过期
      wheres.push({ column: "expiryStatus", value: ["nearExpiry", "expired"], op: "in" });
    } else if (t === "normal") {
      // 正常：非停用 且 正常效期
      wheres.push({ column: "expiryStatus", value: "normal", op: "eq" });
      // 不能直接使用 join 条件时，后续也会在脚本层再次过滤
    }
  }

  const withs = {
    // 仅保留计算耗材状态所需信息
    dictionary: { select: ["name", "dictionaryStatus"] },
  };

  return { wheres, withs };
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

function test1() {
  const d = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  console.log(d);

  const params = {
    name: "",
    code: "",
    spec: "",
    brand: "",
    manufacturer: "",
    expiryDateRange: 5,
    page: 1,
    pagesize: 10,
    rfid: "",
    type: "",
    searchType: "rfid",
    orderbyName: "code",
    orderbyDirection: 0,
  };
  const data = getStock(params);
  console.log(data);
}

function test() {
  console.log("库存查询脚本已加载");
  const inventoryData = Process("models.hv3.stock.inventory.Get", {
    wheres: [
      {
        column: "status",
        value: "inStock",
      },
    ],
    withs: {
      cabinet: { query: { select: ["name"] } },
      dictionary: { select: ["name", "dictionaryStatus"] },
    },

    limit: 200000,
  });
  inventoryData.forEach((item) => {
    item.type = generateType(item);
  });
  //对code和batch分组统计

  let list = groupByCabinetAndCode(inventoryData);
  const orderbyName = "code"; //分有code、rfid、batch
  const orderbyDirection = "asc"; //分有asc、desc
  //排序
  // 调用排序方法
  sortByField(list, orderbyName, orderbyDirection);

  const data = paginateResults(list, 1, 3);

}
// 新增公共排序方法
function sortByField(list, field, direction = "asc") {
  return list.sort((a, b) => {
    const valA = a[field] || "";
    const valB = b[field] || "";
    const sortOrder = direction === "asc" ? 1 : -1;

    // 数值类型排序
    if (!isNaN(valA) && !isNaN(valB)) {
      return (Number(valA) - Number(valB)) * sortOrder;
    }

    // 字符串排序
    return valA.toString().localeCompare(valB.toString()) * sortOrder;
  });
}
function wzhtestSort() {
  let list = [
    {
      name: "a",
      code: "8888",
      batch: "123",
      rfid: "0002",
    },
    {
      name: "b",
      code: "9999",
      batch: "321",
      rfid: "0003",
    },
    {
      name: "c",
      code: "5555",
      batch: "123",
      rfid: "0004",
    },
    {
      name: "d",
      code: "9999",
      batch: "123",
      rfid: "0001",
    },
  ];
  let fields = ["code", "batch", "rfid"];
  let directions = ["asc", "asc", "desc"];
  let data = sortByArrFields(list, fields, directions);

}
// 新增公共排序方法（支持多字段排序）
function sortByArrFields(list, fields, directions) {
  if (!Array.isArray(fields) || !Array.isArray(directions)) {
    throw new Error("排序参数必须是数组");
  }
  if (directions.length !== fields.length) {
    directions = fields.map(() => "asc"); // 自动填充默认排序方向
  }
  //console.log(fields,directions);
  return list.sort((a, b) => {
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const direction = directions[i] === "desc" ? -1 : 1;

      const valA = a[field] ?? "";
      const valB = b[field] ?? "";
      // 默认比较结果，用于后续比较的初始值
      // 0: 相等，1: a > b，-1: a < b

      //这里都按字符串排序
      comparison = String(valA).localeCompare(String(valB)) * direction;
      // 数值类型比较
      // if (!isNaN(valA) && !isNaN(valB)) {
      //   comparison = (Number(valA) - Number(valB)) * direction;
      // }
      // // 字符串比较
      // else {
      //   comparison = String(valA).localeCompare(String(valB)) * direction;
      // }
      //console.log("比较结果：",comparison,field);
      // 当前字段比较出结果则返回，否则继续下一个字段
      if (comparison !== 0) {
        return comparison;
      }
    }
    return 0; // 所有字段都相等
  });
}
//库存分组统计
function groupByCabinetAndCode(list, type) {
  const groupMap = new Map();
  list.forEach((item) => {
    let key = "";
    if (type == "code") {
      // 地点 + 库存状态 + 子码
      key = `${item.current_location_id}_${item.status}_${item.code}`;
    } else if (type == "batch") {
      // 地点 + 库存状态 + 子码 + 批次
      key = `${item.current_location_id}_${item.status}_${item.code}_${item.batch}`;
    } else {
      throw new Error("type参数错误");
    }
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        dictionaryID: item.dictionaryID || 0,
        rfid: item.rfid || "",
        current_location_id: String(item.current_location_id || ''),
        status: item.status || '',
        batch: item.batch || "",
        expiryDate: item.expiryDate || "",
        productionDate: item.productionDate || "",
        code: item.code,
        name: item.name,
        spec: item.spec,
        price: item.price ? Number(item.price).toFixed(2) : "0.00",
        manufacturer: item.manufacturer || "",
        brand: item.brand || "",
        unit: item.unit || "",
        number: 0,
        cabinetID: undefined,
        expiryStatus: item.expiryStatus || "normal",
        nearExpiryDays: item.nearExpiryDays || 0,
        locationName: item.locationName || "",
        type: item.type || "",
      });
    }
    groupMap.get(key).number++;
  });

  return Array.from(groupMap.values());
}

// 优化后的子码查询
function getStockBySubCode(params) {
  try {
    const inventoryData = Process("models.hv3.stock.inventory.Get", {
      wheres: params.wheres,
      withs: params.withs,
      select: [
        "code",
        "name",
        "spec",
        "brand",
        "manufacturer",
        "unit",
        "price",
        "expiryStatus",
      ],
      limit: 200000,
    });

    // 使用Map优化分组性能
    const grouped = inventoryData.reduce((map, item) => {
      if (!map.has(item.code)) {
        map.set(item.code, createItemGroup(item));
      }
      if (
        item.expiryStatus === "expired" ||
        item.expiryStatus === "nearExpiry"
      ) {
        map.get(item.code).type = generateType(item);
      }
      map.get(item.code).number++;
      return map;
    }, new Map());

    return paginateResults([...grouped.values()], page, pagesize);
  } catch (e) {
    log.Error("子码查询失败 | 条件: %j | 错误: %v", wheres, e.stack);
    throw { message: "子码查询失败", code: 500, detail: e.message };
  }
}

// 按批次查询库存信息
function getStockByBatch(params) {
  try {
    let { wheres, withs, orders, page = 1, pagesize = 10 } = params;

    // 获取所有数据，然后将数据按照batch进行分组
    const DataByBatch = Process("models.hv3.stock.inventory.Get", {
      wheres: wheres,
      withs: withs,
      limit: 200000,
    });
    // 将DataByBatch按照batch进行分组，然后将分组后的数据返回给前端
    const result = DataByBatch.reduce((acc, item) => {
      const batch = item.batch;

      if (!acc[batch]) {
        let type = "";
        if (item.expiryStatus === "expired") {
          type += "已过期";
        } else if (item.expiryStatus === "nearExpiry") {
          type += "效期预警";
        } else if (item.expiryStatus === "normal") {
          type += "正常";
        }
        if (item.dictionary?.dictionaryStatus === "stop") {
          type += "spd系统已停用";
        }
        acc[batch] = {
          name: item.name,
          spec: item.spec,
          brand: item.brand,
          manufacturer: item.manufacturer,
          dictionaryID: item.dictionaryID,
          cabinetID: item.cabinetID,
          code: item.code,
          unit: item.unit,
          price: item.price,
          cabinet: { name: item.cabinet?.name || "" },
          type,
          number: 0,
          batch: item.batch,
          productionDate: item.productionDate,
          expiryDate: item.expiryDate,
        };
      }
      acc[batch].number++;
      return acc;
    }, {});

    // 将对象转换成数组，并根据page，pagesize进行分页处理
    const resultArray = Object.values(result);
    const startIndex = (page - 1) * pagesize;
    const endIndex = page * pagesize;
    const paginatedResult = resultArray.slice(startIndex, endIndex);
    const total = resultArray.length;
    return {
      page: page,
      pagesize: pagesize,
      total: total,
      items: paginatedResult,
    };
  } catch (e) {
    log.Error("%v", "按批次查询库存信息失败:" + e);
    throw {
      message: "按批次查询库存信息失败",
      code: "500",
      detail: "服务器内部错误",
    };
  }
}

// 新增默认查询处理函数
function handleDefaultQuery(wheres, withs, orders, page, pagesize) {
  const inventoryData = Process(
    "models.hv3.stock.inventory.Paginate",
    {
      wheres,
      withs: withs,
    },
    page,
    pagesize
  );

  // 添加类型生成逻辑
  const processedData = inventoryData.data.map((item) => ({
    ...item,
    type: generateType(item),
  }));

  return {
    page,
    pagesize,
    total: inventoryData.total,
    items: processedData,
  };
}

// 新增公共类型生成函数
function generateType(item) {
  const statusMap = {
    expired: "已过期",
    nearExpiry: "效期预警",
    normal: "正常",
  };
  // 处理dictionaryStatus为stop的情况

  let type = statusMap[item.expiryStatus] || "";
  if (item.dictionary?.dictionaryStatus === "stop") {
    type = "SPD系统已停用";
  }
  return type.trim();
}

/**
 * 新增公共条目创建函数
 * @param {Object} item - 库存记录
 * @returns {Object} 格式化后的库存条目
 * */
function createItemGroup(item) {
  return {
    name: item.name,
    spec: item.spec,
    brand: item.brand,
    manufacturer: item.manufacturer,
    dictionaryID: item.dictionaryID || 0,
    cabinetID: item.cabinetID || 0,
    code: item.code,
    unit: item.unit,
    price: item.price,
    cabinet: { name: item.cabinet?.name || "" },
    type: generateType(item),
    number: 0,
  };
}

/**库存盘点
 *
 * @param {Object} params - 盘点参数
 * @param {number} params.cabinetID - 货柜ID
 * @param {string[]} params.rfidList - RFID列表
 * @returns {Object} 盘点结果
 */
function stockCheck(params) {
  try {
    const { cabinetID, rfidList = [], cabinetName } = params;

    // 参数校验
    if (!cabinetID) {
      throw new Error("缺少必要参数：cabinetID");
    }
    if (!Array.isArray(rfidList)) {
      throw new Error("rfidList 必须是数组");
    }

    // 获取当前货柜的所有库存记录
    const stockItems = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        { column: "cabinetID", value: cabinetID },
        { column: "status", value: "inStock" },
      ],
      with: {
        cabinet: { select: ["name"] },
      },
      limit: 200000,
    });

    // 创建RFID映射表
    const stockRfidMap = new Map(stockItems.map((item) => [item.rfid, item]));
    const inputRfidSet = new Set(rfidList);

    const resultData = [];
    let realStockCount = 0;

    // 检查库存中的RFID
    stockItems.forEach((item) => {
      const checkStatus = inputRfidSet.has(item.rfid)
        ? "normal"
        : "missingData";

      if (checkStatus === "missingData") {
        resultData.unshift({
          id: item.id,
          dictionaryID: item.dictionaryID,
          rfid: item.rfid,
          batch: item.batch,
          code: item.code,
          name: item.name,
          spec: item.spec,
          price: item.price,
          manufacturer: item.manufacturer,
          brand: item.brand,
          unit: item.unit,
          checkStatus,
        })
      } else
        resultData.push({
          id: item.id,
          dictionaryID: item.dictionaryID,
          rfid: item.rfid,
          batch: item.batch,
          code: item.code,
          name: item.name,
          spec: item.spec,
          price: item.price,
          manufacturer: item.manufacturer,
          brand: item.brand,
          unit: item.unit,
          checkStatus,
        });
    });
    // 检查多余的RFID（存在于输入但不在库存）
    rfidList.forEach((rfid) => {
      if (!stockRfidMap.has(rfid)) {
        // 在库存表中查询
        const stockItem = Process("models.hv3.stock.inventory.Get", {
          wheres: [
            { column: "rfid", value: rfid },
          ]
        })[0]

        resultData.unshift({
          rfid,
          checkStatus: "overData",
          // 其他字段设为空值
          id: stockItem?.id || 0,
          dictionaryID: stockItem?.dictionaryID || 0,
          batch: stockItem?.batch || "-",
          code: stockItem?.code || "-",
          name: stockItem?.name || "-",
          spec: stockItem?.spec || "-",
          price: stockItem?.price || "-",
          manufacturer: stockItem?.manufacturer || "-",
          brand: stockItem?.brand || "-",
          unit: stockItem?.unit || "-",
        });
      }
    });

    // 计算验证结果
    const validateResult =
      stockItems.length === rfidList.length &&
        stockItems.every((item) => inputRfidSet.has(item.rfid))
        ? "normal"
        : "exception";

    return Process(
      "scripts.return.Success",
      {
        cabinetName: cabinetName,
        stockNum: stockItems.length,
        realStockNum: rfidList.length,
        validateResult,
        detailData: resultData,
      },
      "库存核对完成"
    );
  } catch (e) {
    log.Error("%v", "库存盘点失败:" + e.message);
    return Process("scripts.return.Error", null, 404, `异常:${e.message}`);
  }
}

/**
 * 获取出入台账：按 RFID + 时间范围，来源 stock_movement
 * 入参：
 *  - rfid: string (可选)
 *  - code: string (可选：耗材子编码，模糊匹配)
 *  - name: string (可选：耗材名称，模糊匹配)
 *  - startTime: string (YYYY-MM-DD HH:mm:ss) (可选：未传时默认最近7天)
 *  - endTime: string (YYYY-MM-DD HH:mm:ss) (可选：未传时默认最近7天)
 *  - statusList?: string[] (可选：按 status_to in (...) 过滤)
 *  - statusFromList?: string[] (可选：按 status_from in (...) 过滤)
 *  - operationTypes?: string[] (可选：操作类型)
 *  - locationFromIds?: number[] (可选：来源位置ID列表)
 *  - locationToIds?: number[] (可选：目标位置ID列表)
 *  - operatorIds?: number[] (可选：操作人ID列表)
 *  - page?: number (默认 1)
 *  - pagesize?: number (默认 50, 最大 100)
 * 返回：{ page, pagesize, total, items }
 */
function getStockMovementList(params) {
  try {
    const rfid = params?.rfid;
    const code = params?.code;
    const name = params?.name;
    let { startTime, endTime } = params || {};
    const statusList = Array.isArray(params?.statusList)
      ? params.statusList.filter((s) => !!s)
      : null; // 按目标状态过滤（status_to in ...）
    const statusFromList = Array.isArray(params?.statusFromList)
      ? params.statusFromList.filter((s) => !!s)
      : null; // 按原状态过滤（status_from in ...）
    const types = Array.isArray(params?.operationTypes) ? params.operationTypes : null;
    const locationFromIds = Array.isArray(params?.locationFromIds) ? params.locationFromIds : null;
    const locationToIds = Array.isArray(params?.locationToIds) ? params.locationToIds : null;
    const operatorIds = Array.isArray(params?.operatorIds) ? params.operatorIds : null;
    let page = parseInt(params?.page || 1, 10);
    let pagesize = parseInt(params?.pagesize || 50, 10);

    // 时间为空则默认最近7天
    if (!startTime || !endTime) {
      const format = (d) => {
        const pad = (n) => (n < 10 ? '0' + n : '' + n);
        const y = d.getFullYear();
        const m = pad(d.getMonth() + 1);
        const dd = pad(d.getDate());
        const hh = pad(d.getHours());
        const mm = pad(d.getMinutes());
        const ss = pad(d.getSeconds());
        return `${y}-${m}-${dd} ${hh}:${mm}:${ss}`;
      };
      const now = new Date();
      const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      startTime = format(start);
      endTime = format(now);
    }

    page = isNaN(page) || page < 1 ? 1 : page;
    pagesize = isNaN(pagesize) || pagesize < 1 ? 50 : Math.min(100, pagesize);

    // 时间范围改为 ge/le，避免个别驱动 between 解析差异
    const wheres = [
      { column: 'created_at', op: 'ge', value: startTime },
      { column: 'created_at', op: 'le', value: endTime }
    ];
    if (rfid) {
      wheres.push({ column: 'rfid', value: rfid });
    }
    if (types && types.length > 0) {
      wheres.push({ column: 'operation_type', op: 'in', value: types });
    }
    if (statusList && statusList.length > 0) {
      wheres.push({ column: 'status_to', op: 'in', value: statusList });
    }
    if (statusFromList && statusFromList.length > 0) {
      wheres.push({ column: 'status_from', op: 'in', value: statusFromList });
    }
    if (locationFromIds && locationFromIds.length > 0) {
      wheres.push({ column: 'location_from_id', op: 'in', value: locationFromIds });
    }
    if (locationToIds && locationToIds.length > 0) {
      wheres.push({ column: 'location_to_id', op: 'in', value: locationToIds });
    }
    if (operatorIds && operatorIds.length > 0) {
      wheres.push({ column: 'operator_id', op: 'in', value: operatorIds });
    }

    const query = {
      wheres,
      orders: [
        { column: 'created_at', option: 'desc' },
        { column: 'id', option: 'desc' }
      ]
    };

    // 按页查询：Yao 模型 Paginate 入参为 (query, page, pagesize)
    let pageData = Process('models.hv3.stock.stock_movement.Paginate', query, page, pagesize);

    // 为当前页记录补充耗材基础信息（来自 inventory）
    let rawItems = Array.isArray(pageData?.data) ? pageData.data : [];
    let items = rawItems;

    // 如果有 code 或 name 筛选，需要先查询符合条件的 rfid 列表
    if ((code && code.trim()) || (name && name.trim())) {
      // 查询符合条件的库存记录获取 rfid 列表
      const invWheres = [];
      if (code && code.trim()) {
        invWheres.push({ column: 'code', op: 'match', value: code.trim() });
      }
      if (name && name.trim()) {
        invWheres.push({ column: 'name', op: 'match', value: name.trim() });
      }
      const matchedInventory = Process('models.hv3.stock.inventory.Get', {
        select: ['rfid'],
        wheres: invWheres,
        limit: 100000
      }) || [];
      const matchedRfids = matchedInventory.map(inv => inv.rfid).filter(r => !!r);

      if (matchedRfids.length === 0) {
        // 没有匹配的耗材，直接返回空结果
        return {
          "code": 0,
          "message": "ok",
          "data": {
            page,
            pagesize,
            total: 0,
            items: []
          }
        };
      }

      // 添加 rfid in 条件重新查询
      wheres.push({ column: 'rfid', op: 'in', value: matchedRfids });
      query.wheres = wheres;
      pageData = Process('models.hv3.stock.stock_movement.Paginate', query, page, pagesize);
      rawItems = Array.isArray(pageData?.data) ? pageData.data : [];
      items = rawItems;
    }

    if (rawItems.length > 0) {
      const seen = {};
      const rfids = [];
      for (let i = 0; i < rawItems.length; i++) {
        const r = rawItems[i];
        const key = r && r.rfid;
        if (key && !seen[key]) {
          seen[key] = true;
          rfids.push(key);
        }
      }
      if (rfids.length > 0) {
        const inventoryList = Process("models.hv3.stock.inventory.Get", {
          wheres: [{ column: "rfid", op: "in", value: rfids }],
          limit: rfids.length
        });
        const invMap = {};
        if (Array.isArray(inventoryList)) {
          for (let i = 0; i < inventoryList.length; i++) {
            const inv = inventoryList[i];
            if (inv && inv.rfid) {
              invMap[inv.rfid] = inv;
            }
          }
        }
        items = rawItems.map(function (row) {
          const inv = (row && row.rfid && invMap[row.rfid]) ? invMap[row.rfid] : {};
          return Object.assign(
            {},
            row,
            {
              code: inv.code || "",
              name: inv.name || "",
              spec: inv.spec || "",
              manufacturer: inv.manufacturer || "",
              brand: inv.brand || "",
              unit: inv.unit || "",
              batch: inv.batch || ""
            }
          );
        });
      }
    }

    return {
      "code": 0,
      "message": "ok",
      "data": {
        page,
        pagesize,
        total: pageData?.total || 0,
        items
      }
    };
  } catch (e) {
    log.Error('%v', '获取出入台账失败:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

// 获取取用/归还耗材信息（条码盘点）
/**
 * 统一库存状态查询接口（无兼容版）
 *
 * @param {*} params
 * dataList 院内码 / RFID 数组
 * @returns
 *
 * ScanStatus:
 *  - notInStock  未入库
 *  - inStock     在库
 *  - taken       取用未归还
 *  - consumed    已消耗
 *  - usedReturn  消耗退回
 *
 * 返回结构：
 *  {
 *    notInStockList: string[],
 *    inStockList:    ScanConsumable[],
 *    takenList:      ScanConsumable[],
 *    consumedList:   ScanConsumable[],
 *    usedReturnList: ScanConsumable[]
 *  }
 */
function getConsumeOrReturnConsumablesByBarcode(params) {
  try {
    const { dataList } = params || {};
    if (!Array.isArray(dataList)) {
      throw new Error("dataList 必须是数组");
    }
    if (dataList.length === 0) {
      return Process(
        "scripts.return.Success",
        {
          notInStockList: [],
          inStockList: [],
          takenList: [],
          consumedList: [],
          usedReturnList: []
        },
        "无查询数据"
      );
    }

    // 批量查询所有 RFID
    const inventoryData = Process("models.hv3.stock.inventory.Get", {
      wheres: [{ column: "rfid", value: dataList, op: "in" }],
      withs: {
        cabinet: { query: { select: ["name"] } },
        operatingRoom: { query: { select: ["name"] } }
      },
      limit: dataList.length
    });

    // 使用 Map 加速查找
    const inventoryMap = new Map(inventoryData.map(item => [item.rfid, item]));

    // 【性能优化】批量预取所有RFID的取用记录和用户信息
    let takeRecordMap = new Map();
    let userInfoMap = new Map();
    try {
      // 1. 批量获取所有RFID的最近取用记录
      const allRfids = inventoryData.map(item => item.rfid);
      if (allRfids.length > 0) {
        const takeRecords = Process("models.hv3.log.take_and_return_detail.Get", {
          wheres: [{ column: "rfid", value: allRfids, op: "in" }],
          withs: {
            operationRecord: {
              query: {
                select: ["operationRecordId", "created_at", "operatorId"]
              }
            }
          },
          orders: [{ column: "created_at", option: "desc" }]
        }) || [];
        // 只保留每个RFID的最新一条记录
        takeRecords.forEach(record => {
          if (!takeRecordMap.has(record.rfid)) {
            takeRecordMap.set(record.rfid, record);
          }
        });

        // 2. 收集所有操作人ID，批量查询用户信息
        const operatorIds = [...new Set(
          takeRecords
            .map(r => r.operationRecord?.operatorId)
            .filter(id => id != null)
        )];
        if (operatorIds.length > 0) {
          const users = Process("models.admin.user.Get", {
            select: ["id", "name"],
            wheres: [{ column: "id", value: operatorIds, op: "in" }]
          }) || [];
          users.forEach(u => userInfoMap.set(u.id, u));
        }
      }
    } catch (e) {
      log.Error("%v", "批量预取取用记录/用户信息失败(不影响主流程):" + e.message);
    }

    // 预格式化数据（复用现有格式，包含 status / cabinet 信息）- 使用预取的数据
    const formattedItems = inventoryData.reduce((acc, item) => {
      acc.set(item.rfid, formatStockItemByScanWithCache(item, takeRecordMap, userInfoMap));
      return acc;
    }, new Map());

    // 为可归还耗材预计算推荐归还地点：最近一条 Take movement 的 location_from_id
    let suggestedReturnMap = new Map();
    try {
      const movements = Process("models.hv3.stock.stock_movement.Get", {
        select: ["rfid", "location_from_id", "id"],
        wheres: [
          { column: "rfid", value: dataList, op: "in" },
          { column: "operation_type", value: "Take" }
        ],
        orders: [{ column: "id", option: "desc" }]
      }) || [];
      suggestedReturnMap = new Map();
      movements.forEach(m => {
        const r = String(m.rfid || "");
        if (!r) return;
        if (suggestedReturnMap.has(r)) return; // 已有则保留最新一条
        if (m.location_from_id == null) return;
        suggestedReturnMap.set(r, m.location_from_id);
      });

      // 批量获取地点名称
      const locationIds = Array.from(new Set(suggestedReturnMap.values())).map(String);
      let locationNameMap = new Map();
      if (locationIds.length > 0) {
        const locations = Process("models.hv3.stock.locations.Get", {
          select: ["id", "name"],
          wheres: [{ column: "id", value: locationIds, op: "in" }],
          limit: locationIds.length
        }) || [];
        locations.forEach(loc => {
          locationNameMap.set(String(loc.id), loc.name || "");
        });
      }
      // 把来源地点挂到已格式化的条目上，供前端作为明细级归还地点
      suggestedReturnMap.forEach((locId, rfid) => {
        const formatted = formattedItems.get(rfid);
        if (formatted) {
          formatted.from_location_id = String(locId);
          formatted.from_location_name = locationNameMap.get(String(locId)) || "";
        }
      });
    } catch (e) {
      log.Error("%v", "查询推荐归还地点失败(不影响主流程):" + e.message);
    }

    // 新版统一返回结构
    const result = {
      notInStockList: [],
      inStockList: [],
      takenList: [],
      consumedList: [],
      usedReturnList: []
    };

    // 单次遍历原始数据列表，确保与请求顺序对应
    dataList.forEach(rfid => {
      const item = inventoryMap.get(rfid);

      if (!item) {
        // 未入库：仅返回 rfid
        result.notInStockList.push(String(rfid));
        return;
      }

      const formatted = formattedItems.get(rfid) || formatStockItemByScan(item);
      switch (item.status) {
        case "inStock":
          result.inStockList.push(formatted);
          break;
        case "taken":
          result.takenList.push(formatted);
          break;
        case "consumed":
          result.consumedList.push(formatted);
          break;
        case "usedReturn":
          result.usedReturnList.push(formatted);
          break;
        default:
          // 未知状态暂按未入库处理，避免静默丢失
          log.Warn("%v", "未知库存状态, rfid="+ String(rfid)+" status="+String(item.status));
          result.notInStockList.push(String(rfid));
          break;
      }
    });

    return Process("scripts.return.Success", result, "查询耗材库存状态成功");
  } catch (e) {
    log.Error("%v", "查询取用/归还耗材信息失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// 新增格式化函数
function formatStockItem(item) {
  return {
    id: item.id,
    rfid: item.rfid,
    batch: item.batch,
    expiryDate: item.expiryDate,
    productionDate: item.productionDate,
    code: item.code,
    name: item.name,
    spec: item.spec,
    manufacturer: item.manufacturer,
    brand: item.brand,
  };
}

function formatStockItemByScan(item) {
  // 根据item.rifd 获取最后一个取用用户信息
  let takeRecord = Process("models.hv3.log.take_and_return_detail.Get", {
    wheres: [{ column: "rfid", value: item.rfid }],
    withs: {
      operationRecord: {
        query: {
          select: ["operationRecordId", "created_at", "operatorId"]
        }
      }
    },
    order: { column: "created_at", direction: "desc" },
    limit: 1,
  });

  let _userIfo = takeRecord[0]?.operationRecord.operatorId ? Process("models.admin.user.Find", takeRecord[0].operationRecord.operatorId, {
    select: ["name"]
  }) : null

  return {
    lastOperationTime: takeRecord[0]?.operationRecord?.created_at || "",
    lastOperatorName: _userIfo?.name || "未知",
    id: item.id,
    rfid: item.rfid,
    unit: item.unit || "",
    status: item.status,
    current_location_id: String(item.current_location_id || ''),
    batch: item.batch,
    expiryDate: item.expiryDate,
    productionDate: item.productionDate,
    code: item.code,
    name: item.name,
    spec: item.spec,
    manufacturer: item.manufacturer,
    brand: item.brand,
    cabinetID: item.cabinetID,
    cabinetName: item.cabinet?.name || "",
    operatingRoomName: item.operatingRoom?.name || "",
  };
}

// 【性能优化】使用预取缓存的格式化函数，避免N+1查询
function formatStockItemByScanWithCache(item, takeRecordMap, userInfoMap) {
  const takeRecord = takeRecordMap.get(item.rfid);
  const operatorId = takeRecord?.operationRecord?.operatorId;
  const userInfo = operatorId ? userInfoMap.get(operatorId) : null;

  return {
    lastOperationTime: takeRecord?.operationRecord?.created_at || "",
    lastOperatorName: userInfo?.name || "未知",
    id: item.id,
    rfid: item.rfid,
    unit: item.unit || "",
    status: item.status,
    current_location_id: String(item.current_location_id || ''),
    batch: item.batch,
    expiryDate: item.expiryDate,
    productionDate: item.productionDate,
    code: item.code,
    name: item.name,
    spec: item.spec,
    manufacturer: item.manufacturer,
    brand: item.brand,
    cabinetID: item.cabinetID,
    cabinetName: item.cabinet?.name || "",
    operatingRoomName: item.operatingRoom?.name || "",
  };
}

//按用户权限处理越权

function handleOverTakeByUserPermission(params) {
  // 需要获取取用单数据,
  //逻辑：从待上架单中获取rfid耗材记录，某个字段中保存特权用户数组，如果用户id在数组中，就可以取用，
  // 不在数组中的就是越单处理，如果这个值是null或空时按任何人都可以取用处理，这里就可以跳过
  console.log(
    "用户权限限制：byOutboundOrder，按待上架单中的权限设计进行越单处理"
  );
  log.Info("用户权限限制：byOutboundOrder，按待上架单中的权限设计进行越单处理");
  const {
    timestamp,
    userID,
    userName,
    cabinetID,
    takeList = [],
    returnList = [],
  } = params;
  let overTakeObj = [];

  // 【性能优化】批量查询所有RFID的权限信息，替代逐条SQL查询
  const allRfids = [
    ...takeList.map(item => item.rfid),
    ...returnList.map(item => item.rfid)
  ].filter(rfid => rfid != null);

  let permissionMap = new Map();
  if (allRfids.length > 0) {
    const query = new Query("default");
    const rfidPlaceholders = allRfids.map(() => '?').join(',');
    const permissions = query.Get({
      sql: {
        stmt: `SELECT rfid, consumePermission FROM pendingInboundOrder WHERE rfid IN (${rfidPlaceholders})`,
        args: allRfids,
      },
    }) || [];
    permissions.forEach(p => {
      if (p.rfid) permissionMap.set(p.rfid, p.consumePermission);
    });
  }

  // 处理取用列表
  takeList.forEach((item) => {
    const consumePermission = permissionMap.get(item.rfid);
    if (consumePermission) {
      const privilegeUserID = [...consumePermission];
      console.log(
        "Array.isArray(privilegeUserID)",
        Array.isArray(privilegeUserID)
      );
      if (
        privilegeUserID &&
        Array.isArray(privilegeUserID) &&
        !privilegeUserID.includes(Number(userID))
      ) {
        //添加越单记录
        overTakeObj.push({
          ...item,
          overtakeType: "taksOverCabinet",
          takeReturnType: "take",
          cabinetID,
          userID,
          userName,
          id: null,
          created_at: timestamp,
        });
      }
    }
  });

  // 处理归还列表
  returnList.forEach((item) => {
    const consumePermission = permissionMap.get(item.rfid);
    if (consumePermission) {
      const privilegeUserID = [...consumePermission];
      console.log("privilegeUserID", privilegeUserID);
      if (
        privilegeUserID &&
        Array.isArray(privilegeUserID) &&
        !privilegeUserID.includes(Number(userID))
      ) {
        overTakeObj.push({
          ...item,
          overtakeType: "taksOverCabinet",
          takeReturnType: "return",
          cabinetID,
          userID,
          userName,
          id: null,
          created_at: timestamp,
        });
      }
    }
  });

  console.log("用户越单记录处理完毕：" + JSON.stringify(overTakeObj));
  Process("scripts.hv3.warning.overtake.addOvertakeLog", overTakeObj);
  log.Info("用户越单记录处理完毕：" + JSON.stringify(overTakeObj));
}

//按指定货柜处理越权

function handleOverTakeBySpecifyCabinet(params) {
  const {
    timestamp,
    userID,
    userName,
    specifyCabinetID,
    cabinetID,
    takeList = [],
    returnList = [],
  } = params;
  log.Info("用户权限限制：specifyCabinet，按指定货柜权限下处理越权");
  console.log("用户指定货柜权限验证");
  if (!specifyCabinetID) {
    return;
  }
  const allowedCabinets = [...specifyCabinetID];
  log.Info(`${userName}用户指定货柜数组为：${allowedCabinets}`);
  console.log("用户指定货柜数组为：" + allowedCabinets);
  if (!allowedCabinets.includes(Number(cabinetID))) {
    console.log("记录越权操作");
    // 记录越权操作
    const obj1 = takeList.map((item) => ({
      ...item,
      overtakeType: "taksOverCabinet",
      takeReturnType: "take",
      cabinetID,
      userName,
      userID,
      id: null,
      created_at: timestamp,
    }));
    console.log("越权操作记录为：" + JSON.stringify(obj1));
    const obj2 = returnList.map((item) => ({
      ...item,
      overtakeType: "taksOverCabinet",
      takeReturnType: "return",
      cabinetID,
      userName,
      userID,
      id: null,
      created_at: timestamp,
    }));
    const OverTakeObj = [...obj1, ...obj2];
    console.log("越权操作记录为：" + JSON.stringify(OverTakeObj));
    Process("scripts.hv3.warning.overtake.addOvertakeLog", OverTakeObj);
    log.Info("用户越柜记录处理完毕：" + JSON.stringify(OverTakeObj));
    console.log("用户越柜记录处理完毕：" + JSON.stringify(OverTakeObj));
  }
}

// 创建取用/归还操作记录
  /**
   * 创建取用/归还操作记录（统一普通模式）
   * @param {*} params 
   * @returns 
   */
  function createTakeAndReturnLog(params) {
    try {
      const {
        userID,
        openDoorTime,
        closeDoorTime,
        cabinetID,
        operationroomId,
        from_location_id,
        to_location_id,
        takeList = [],
        returnList = [],
      } = params;

      if (!userID || !cabinetID || !openDoorTime || !closeDoorTime) {
        throw new Error("缺少必要参数: 用户ID/货柜ID/开关门时间");
      }
      if (!Array.isArray(takeList) || !Array.isArray(returnList)) {
        throw new Error("takeList 和 returnList 必须是数组");
      }

      const hasTake = Array.isArray(takeList) && takeList.length > 0;
      const hasReturn = Array.isArray(returnList) && returnList.length > 0;
      const hasDetails = hasTake || hasReturn;
      if (!hasDetails) {
        return Process("scripts.return.Success", {}, "无操作记录");
      }

      // 取用场景：目标地点由前端在整单级别通过顶层 to_location_id 明确传入，
      // 后端不再依赖明细级 to_location_id 或任何默认兜底逻辑。
      let takeToLocationId = null;
      if (hasTake) {
        const num = Number(to_location_id);
        if (!Number.isFinite(num) || num <= 0) {
          throw new Error("取用场景必须提供合法的 to_location_id（整单目标地点）");
        }
        takeToLocationId = num;
      }

      // 判断 closeDoorTime 和 openDoorTime 是否是 dateTime 格式
      if (!isValidDateTime(openDoorTime) || !isValidDateTime(closeDoorTime)) {
        throw new Error("开关门时间格式错误，请使用 yyyy-MM-dd HH:mm:ss 格式");
      }
    console.log("获取用户信息并验证权限");
    // 获取用户信息并验证权限
    const user = Process("models.admin.user.Get", {
      wheres: [{ column: "id", value: userID }],
      withs: {
        dept: { select: ["name"] },
      },
    })[0];
    if (!user) throw new Error("用户不存在");
    const userName = user.name;
    const deptName = user.dept?.name || "";
    let cabinetCode = "";
    if (cabinetID) {
      const cabinet = Process("models.hv3.cabinet.cabinet.Get", {
        wheres: [{ column: "id", value: cabinetID }],
      })[0];
      if (cabinet) {
        cabinetCode = cabinet.macAddress || "";
      }
    }
    const specifyCabinetID = user.specifyCabinetID;
    // 权限验证逻辑优化
    if (user.dictionaryManagementPermission === "specifyCabinet") {
      //指定货柜
      handleOverTakeBySpecifyCabinet({
        timestamp: closeDoorTime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
        userID,
        userName,
        specifyCabinetID,
        cabinetID,
        takeList,
        returnList,
      });
    } else if (user.dictionaryManagementPermission === "byOutboundOrder") {
      //按待上架单中的权限设计进行越单处理
      handleOverTakeByUserPermission({
        timestamp: closeDoorTime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
        userID,
        userName,
        cabinetID,
        takeList,
        returnList,
      });
    }
    //保存到取用归还记录表中
    console.log("保存到取用归还记录表中");
    // 参数预处理
    const sanitizedParams = {
      operatorId: userID,
      cabinetID: Number(cabinetID),
      openDoorTime: openDoorTime,
      closeDoorTime: closeDoorTime,
      operatingRoomID: operationroomId,
      timestamp: closeDoorTime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
      takeList: takeList.map((item) => ({
        ...item,
        cabinetID: Number(cabinetID),
      })),
      returnList: returnList.map((item) => ({
        ...item,
        cabinetID: Number(cabinetID),
      }))
    };

    // 预取各RFID当前状态与来源位置（用于 movement 的 status_from/location_from_id）
    const beforeStatusMap = new Map();
    const fromLocationMap = new Map();
    const currentLocationMap = new Map();
    // 归还并发校验：客户端可通过 expected_current_location_id 声明期望位置
    const expectedLocationMap = new Map();
    returnList.forEach((item) => {
      if (item && item.rfid && item.expected_current_location_id != null) {
        const rid = String(item.rfid);
        const exp = String(item.expected_current_location_id).trim();
        if (rid && exp) {
          expectedLocationMap.set(rid, exp);
        }
      }
    });

    try {
      const rfidsAll = [...new Set([
        ...takeList.map(it => it.rfid).filter(Boolean),
        ...returnList.map(it => it.rfid).filter(Boolean)
      ])];
      if (rfidsAll.length > 0) {
        const invsBefore = Process('models.hv3.stock.inventory.Get', {
          wheres: [{ column: 'rfid', value: rfidsAll, op: 'in' }]
        }) || [];
        invsBefore.forEach(inv => {
          const rfid = String(inv.rfid || "");
          if (!rfid) return;
          beforeStatusMap.set(rfid, inv.status || null);
          const loc =
            inv.current_location_id ??
            inv.operatingRoomID ??
            inv.cabinetID ??
            null;
          fromLocationMap.set(rfid, loc);
          if (inv.current_location_id != null) {
            currentLocationMap.set(rfid, String(inv.current_location_id));
          }
        });

        // 并发校验：仅针对归还明细，比较预期当前位置与实时库存当前位置
        const conflictRfids = [];
        expectedLocationMap.forEach((expected, rfid) => {
          if (!currentLocationMap.has(rfid)) return;
          const current = currentLocationMap.get(rfid);
          if (String(expected) !== String(current)) {
            conflictRfids.push(rfid);
          }
        });
        if (conflictRfids.length > 0) {
          // 返回409，前端可根据 data.rfids 做友好提示
          return Process("scripts.return.RError", { rfids: conflictRfids }, 409, "位置不一致");
        }
      }
    } catch (e) {
      log.Error('%v', '预取库存状态/位置失败(不影响后续):' + e.message);
    }

    // 为归还明细预计算“推荐归还地点”：最近一条 Take movement 的 location_from_id
    const suggestedReturnMap = new Map();
    try {
      const movementList = Process("models.hv3.stock.stock_movement.Get", {
        select: ["rfid", "location_from_id", "id", "operation_type"],
        wheres: [
          { column: "rfid", value: [...beforeStatusMap.keys()], op: "in" },
          { column: "operation_type", value: "Take" }
        ],
        orders: [{ column: "id", option: "desc" }]
      }) || [];
      movementList.forEach(m => {
        const r = String(m.rfid || "");
        if (!r) return;
        if (suggestedReturnMap.has(r)) return; // 保留最新一条
        if (m.location_from_id == null) return;
        suggestedReturnMap.set(r, m.location_from_id);
      });
    } catch (e) {
      log.Error("%v", "查询推荐归还地点失败(不影响主流程):" + e.message);
    }

    // 构建明细级上下文（统一处理取用与归还）
    const detailContexts = [];

    takeList.forEach((item) => {
      const rfid = item.rfid;
      if (!rfid) {
        return;
      }
      const fromLoc = fromLocationMap.has(rfid) ? fromLocationMap.get(rfid) : null;
      const toLoc = takeToLocationId;
      if (!Number.isFinite(toLoc) || toLoc <= 0) {
        throw new Error(`取用明细目标地点非法: rfid=${rfid}`);
      }
      detailContexts.push({
        rfid,
        type: "take",
        statusBefore: beforeStatusMap.get(rfid) || null,
        fromLocationId: fromLoc,
        toLocationId: toLoc,
        raw: item,
      });
    });

    returnList.forEach((item) => {
      const rfid = item.rfid;
      if (!rfid) {
        return;
      }
      const fromLoc = fromLocationMap.has(rfid) ? fromLocationMap.get(rfid) : null;
      let toLoc = null;

      // 归还场景：目标地点优先按最近一次取用记录的来源地点反推
      if (suggestedReturnMap.has(rfid)) {
        toLoc = Number(suggestedReturnMap.get(rfid));
      }

      // 【Fallback】如果查不到 Take 记录，使用当前 current_location_id
      // 适用场景：usedReturn 状态耗材可能没有 Take 记录（直接消耗后退回）
      if (!Number.isFinite(toLoc) || toLoc <= 0) {
        if (fromLoc != null && Number.isFinite(Number(fromLoc)) && Number(fromLoc) > 0) {
          toLoc = Number(fromLoc);
          log.Info("%v", "归还明细使用 fallback 位置: rfid=" + rfid + ", toLoc=" + toLoc);
        }
      }

      if (!Number.isFinite(toLoc) || toLoc <= 0) {
        throw new Error(`归还明细目标地点非法: rfid=${rfid}`);
      }
      detailContexts.push({
        rfid,
        type: "return",
        statusBefore: beforeStatusMap.get(rfid) || null,
        fromLocationId: fromLoc,
        toLocationId: toLoc,
        raw: item,
      });
    });

    // 明细级更新库存位置：按 type/目标地点分组批量更新
    try {
      const groupedByTo = {};
      detailContexts.forEach((ctx) => {
        if (!Number.isFinite(ctx.toLocationId) || ctx.toLocationId <= 0) {
          return;
        }
        const key = `${ctx.type}@${ctx.toLocationId}`;
        if (!groupedByTo[key]) {
          groupedByTo[key] = { toLocationId: ctx.toLocationId, rfids: [] };
        }
        groupedByTo[key].rfids.push(ctx.rfid);
      });

      Object.values(groupedByTo).forEach((group) => {
        const rfids = group.rfids.filter(Boolean);
        if (rfids.length === 0) return;
        Process(
          'models.hv3.stock.inventory.updatewhere',
          { wheres: [{ column: 'rfid', value: rfids, op: 'in' }] },
          { current_location_id: Number(group.toLocationId) }
        );
      });
    } catch (e) {
      log.Error('%v', '更新库存位置失败(不影响后续):' + e.message);
    }
    // 调用操作记录服务（先落“取用/归还”日志以便拿到 detailId）
    const _ret = Process(
      "scripts.hv3.log.operation.addTakeAndReturnLog",
      sanitizedParams
    );
    const _map = (_ret && _ret.data && _ret.data.detailIdsByRfid) ? _ret.data.detailIdsByRfid : {};

    // 【性能优化】依据日志明细ID写 movement - 批量查重和批量插入
    try {
      // 1. 收集所有需要写入的 log_source_id
      const logSourceIds = [];
      const movementDataList = [];

      detailContexts.forEach((ctx) => {
        const rfid = ctx.rfid;
        if (!rfid) return;

        const detailId = _map?.[rfid];
        const _src = detailId ? `take_and_return_detail&${detailId}` : null;

        const prev =
          ctx.statusBefore ||
          (ctx.type === "take" ? "inStock" : "taken");
        const opType = ctx.type === "take" ? "Take" : "ReturnUnused";
        const statusTo = ctx.type === "take" ? "taken" : "inStock";
        const fromId =
          ctx.fromLocationId != null && Number.isFinite(Number(ctx.fromLocationId))
            ? Number(ctx.fromLocationId)
            : null;
        const toId =
          ctx.toLocationId != null && Number.isFinite(Number(ctx.toLocationId))
            ? Number(ctx.toLocationId)
            : null;

        if (_src) {
          logSourceIds.push(_src);
        }

        movementDataList.push({
          rfid,
          operation_type: opType,
          status_from: prev,
          status_to: statusTo,
          location_from_id: fromId,
          location_to_id: toId,
          operator_id: Number(userID) || null,
          device_id: null,
          log_source_id: _src
        });
      });

      // 2. 批量查重（一次性获取所有已存在的 log_source_id）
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

      // 3. 过滤掉已存在的，批量插入新的 movement
      const newMovements = movementDataList.filter(m =>
        !m.log_source_id || !existingLogSourceIds.has(m.log_source_id)
      );
      if (newMovements.length > 0) {
        const { columns, values } = Process('utils.arr.split', newMovements);
        let BATCH_SIZE = 1800;
        try {
          BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInsertBatchSize', columns.length, BATCH_SIZE);
        } catch (e) { }
        for (let i = 0; i < values.length; i += BATCH_SIZE) {
          const chunk = values.slice(i, i + BATCH_SIZE);
          Process('models.hv3.stock.stock_movement.Insert', columns, chunk);
        }
      }
    } catch (e) {
      log.Error('%v', '取用/归还 movement 写入失败:' + e.message);
    }

    return _ret;
  } catch (e) {
    log.Error(
      "操作记录创建失败 | 用户:%s 货柜:%s | 错误:%s",
      params.userID,
      params.cabinetID,
      e.message
    );
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}


// 新增日期时间格式验证函数
function isValidDateTime(dateTime) {
  const dateTimeRegex = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
  return dateTimeRegex.test(dateTime);
}
function isValidDate(date) {
  const dateTimeRegex = /^\d{4}-\d{2}-\d{2}$/;
  return dateTimeRegex.test(date);
}

/**
 * 获取库存预警列表
 * @param {Object} params - 查询参数
 * @param {number} [params.page=1] - 当前页码
 * @param {number} [params.pagesize=10] - 分页大小
 * @returns {Object} - 包含分页信息和库存预警列表的对象
 */
function getInventoryWarningList(params) {
  try {
    const page = Math.max(1, parseInt(params.page || 1));
    const pagesize = Math.min(1000, parseInt(params.pagesize || 10));

    let { suppliesList, hasAppWithoutReplList } = Process(
      "scripts.hv3.schedules.autoApply.getStockStatus"
    );
    console.log(suppliesList);
    console.log("hasApp", hasAppWithoutReplList);
    //得到数量
    const appliedNum = hasAppWithoutReplList.length;
    const unappliedNum = suppliesList.length;
    //添加类别
    suppliesList.forEach((item) => {
      item.status = "unapplied";
    });
    hasAppWithoutReplList.forEach((item) => {
      item.status = "applied";
    });

    const finalList = [...suppliesList, ...hasAppWithoutReplList];
    // console.log(finalList);
    let goodsCodes = finalList.map((item) => item.code);
    console.log("所有Code", JSON.stringify(goodsCodes));
    const inventoryList = Process("models.hv3.dictionary.all.Get", {
      select: ["id", "subCode", "name", "specifiacation", "brand", "manufacturer", "unit"],
      wheres: [{ column: "subCode", value: [...goodsCodes], op: "in" }],
    });
    console.log(inventoryList);
    const stockMap = inventoryList.reduce((map, item) => {
      map[item.subCode] = item;
      return map;
    }, {});
    // console.log("stockMap",JSON.stringify(stockMap));

    // 分页处理
    const list = paginateResults(finalList, page, pagesize);
    //console.log("list",list);
    const items = list?.items?.map((item) => {
      console.log("子码：", item.code);
      return ({
        name: stockMap[item.code].name || "",
        code: item.code || "",
        spec: stockMap[item.code].specifiacation || "",
        brand: stockMap[item.code].brand || "",
        manufacturer: stockMap[item.code].manufacturer || "",
        safeStockQuantity: item.safeStockQuantity || 0,
        unit: stockMap[item.code].unit || "",
        status: item.status || "",
        number: item.number || 0,
        maxStockQuantity: item.maxStockQuantity || 0,
      })
    });

    return Process(
      "scripts.return.Success",
      {
        pagesize: list.pagesize,
        page: list.page,
        total: list.total,
        appliedNum,
        unappliedNum,
        items,
      },
      "获取库存预警列表成功"
    );
  } catch (e) {
    log.Error("获取库存预警列表失败: %v", e);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

function getOvertakeHandle(params) {
  try {
    if (
      !params.page ||
      params.page < 1 ||
      !params.pagesize ||
      params.pagesize < 1
    ) {
      throw new Error("分页参数异常");
    }
    // 参数校验和默认值设置
    const page = Math.max(1, parseInt(params.page) || 1);
    const pagesize = Math.min(1000, parseInt(params.pagesize) || 10);

    // 构建查询条件
    const wheres = [
      {
        column: "handlingMethod",
        value: null,
        op: "notnull", //不是空的
      },
    ];
    const orders = [{ column: "id", option: "desc" }];

    // 条件过滤
    let user = null;
    if (params.name) {
      user = Process("models.admin.user.Get", {
        wheres: [{ column: "name", value: params.name }],
      })[0];
      if (user) {
        wheres.push({ column: "userID", value: user.id });
      }
    }
    if (params.userID) {
      wheres.push({ column: "userID", value: params.userID });
    }
    if (params.cabinetID) {
      wheres.push({ column: "cabinetID", value: params.cabinetID });
    }
    if (params.handlingMethod) {
      wheres.push({ column: "handlingMethod", value: params.handlingMethod });
    }
    if (params.date && params.date.length === 2) {
      if (params.date[0] && params.date[1]) {
        // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
        const startTime = params.date[0].includes(' ') ? params.date[0] : `${params.date[0]} 00:00:00`;
        const endTime = params.date[1].includes(' ') ? params.date[1] : `${params.date[1]} 23:59:59`;
        wheres.push({
          column: "created_at",
          value: startTime,
          op: "gt",
        });
        wheres.push({
          column: "created_at",
          value: endTime,
          op: "lt",
        });
      }
    }
    console.log("wheres:", wheres);
    // 获取基础数据
    const data = Process(
      "models.hv3.warning.overtake.Paginate",
      {
        wheres,
        orders,
        withs: {
          user: { select: ["name"] },
        },
      },
      page, // 当前页码
      pagesize // 每页数量
    );

    console.log("data:", data);
    let res = {
      page,
      pagesize,
      total: data.total,
      items: data.data.map((item) => {
        return {
          id: item.id,
          name: item.name,
          code: item.code,
          spec: item.spec,
          unit: item.unit || "",
          rfid: item.rfid,
          handlingMethod: item.handlingMethod || "",
          takeTime: item.created_at,
          handler: item.user?.name,
          userName: item.userName,
          handleTime: item.updated_at || "",
          takeReturnType: item.takeReturnType,
        };
      }),
    };
    return Process("scripts.return.Success", res, "获取越权处理记录成功");
  } catch (e) {
    log.Error("%v", "获取越权处理记录失败：" + e.stack);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
/**
 * 获取盘点异常处理记录（分页）
 * @param {Object} params - 查询参数 {
 *   page: 页码,
 *   pagesize: 每页数量,
 *   errorType: 错误类型,
 *   cabinetID: 货柜ID,
 *   handleType: 处理方式,
 *   date: [开始日期, 结束日期]
 * }
 */
function getCallInventoryErrorHandle(params) {
  try {
    // 参数校验
    if (
      !params.page ||
      params.page < 1 ||
      !params.pagesize ||
      params.pagesize < 1
    ) {
      throw new Error("分页参数异常");
    }

    // 参数校验和默认值设置
    const page = Math.max(1, parseInt(params.page) || 1);
    const pagesize = Math.min(1000, parseInt(params.pagesize) || 10);
    // 构建查询条件
    const wheres = [];
    console.log("params:", params);
    if (params.errorType) {
      if (["shortage", "excess"].includes(params.errorType)) {
        const errType = params.errorType == "shortage" ? "missingData" : "overData";
        wheres.push({ column: "errorType", value: errType });
      } else {
        throw new Error("错误类型异常,errorType只能是shortage或excess");
      }
    }
    if (params.cabinetID) {
      wheres.push({ column: "cabinetID", value: params.cabinetID });
    }
    if (params.handleType) {
      if (["return", "takeAway", "correctRecord", "disappear"].includes(params.handleType)) {
        let handleType = "disappear";
        if (params.handleType == "return") {
          handleType = "putback";
        } else if (params.handleType == "takeAway") {
          handleType = "delete";
        } else if (params.handleType == "correctRecord") {
          handleType = "modify";
        } else {

        }
        wheres.push({ column: "handleMethod", value: handleType });
      } else {
        throw new Error("处理方式异常,handleType只能是return或takeAway或correctRecord");
      }
    }
    if (params.date && params.date.length === 2) {
      if (params.date[0] && params.date[1]) {
        // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
        const startTime = params.date[0].includes(' ') ? params.date[0] : `${params.date[0]} 00:00:00`;
        const endTime = params.date[1].includes(' ') ? params.date[1] : `${params.date[1]} 23:59:59`;
        wheres.push({
          column: "created_at",
          value: startTime,

          op: "gt",
        });
        wheres.push({
          column: "created_at",
          value: endTime,
          op: "lt",
        });
      }
    }
    const withs = {
      cabinet: {
        query: {
          select: ["id", "name"],
        },
      },
      user: {
        query: {
          select: ["name"],
        },
      },
    };
    const orders = [{ column: "inventoryTime", option: "desc" }];
    //console.log("wheres:", wheres);
    // 获取操作日志数据
    const res = Process(
      "models.hv3.log.InventoryAbnormalRecord.Paginate",
      {
        wheres,
        orders,
        withs
      },
      page, // 当前页码
      pagesize // 每页数量}
    );
    //console.log("res:", res);
    const data = {
      page: res.page,
      pagesize: res.pagesize,
      total: res.total,
      items: res.data.map((item) => {
        return {
          name: Process("models.hv3.stock.inventory.get", {
            wheres: [{
              column: "RFID",
              value: item.RFID,
            }]
          })[0]?.name || "不知名耗材",
          cabinet: item.cabinet,
          rfid: item.RFID,
          errorType: item.errorType == "missingData" ? "shortage" : "excess",
          callInventoryTime: item.inventoryTime,
          handleType: (item.handleMethod == "putback" ? "return" :
            (item.handleMethod == "delete" ? "takeAway" :
              (item.handleMethod == "modify" ? "correctRecord" :
                (item.handleMethod == "disappear" ? "disappear" : "")))) || "",
          description: item.remark || "",
          user: item.user,
          handleTime: item.created_at,
        };
      }),
    };
    console.log("data:", data);
    return Process("scripts.return.Success", data, "异常处理记录查询成功");
  } catch (e) {
    log.Error("异常处理记录查询失败 | 参数: %j | 错误: %v", params, e.stack);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function wzh() {
  const start = "2025-07-07 00:00:00";
  const end = "2025-07-08 23:59:59";
  const res = Process(
    "models.hv3.log.TakeConfirm.Get",
    {
      wheres: [
        { column: "confirmTime", value: start, op: "gt" },
        { column: "confirmTime", value: end, op: "lt" }
      ],
    });
  console.log(res);
}
function testCreateTakeOrder() {
  //创建确认
  const updateobj = {
    takeTime: "2025-07-16",
    consumeConsumables: [1, 2, 5, 6],
  };
  console.log("创建操作确认记录", updateobj);
  const result = Process("models.hv3.log.TakeConfirm.Create", updateobj);
  console.log("ok ");
}
function getTakeOrReturnConfirm(params) {
  try {
    // 参数校验
    if (
      !params.page ||
      params.page < 1 ||
      !params.pagesize ||
      params.pagesize < 1
    ) {
      throw new Error("分页参数异常");
    }
    console.log(params);
    // 参数处理
    const page = Math.max(1, parseInt(params.page));
    const pagesize = Math.min(1000, parseInt(params.pagesize));
    const wheres = [];

    // 构建查询条件
    if (params.userID) {
      wheres.push({ column: "userID", value: params.userID });
    }
    if (params.confirmType != null) {
      wheres.push({ column: "isObjection", value: params.confirmType });
    }
    if (params.confirmStatus != null && params.confirmStatus == 'unconfirmed') {
      wheres.push({ column: "confirmTime", op: "null" });

    } else if (params.confirmStatus != null && params.confirmStatus == 'confirmed') {
      wheres.push({ column: "confirmTime", op: "notnull" });
    }
    if (params.date?.length === 2) {
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const startTime = params.date[0].includes(' ') ? params.date[0] : `${params.date[0]} 00:00:00`;
      const endTime = params.date[1].includes(' ') ? params.date[1] : `${params.date[1]} 23:59:59`;
      wheres.push({ column: "confirmTime", value: startTime, op: "gt" });
      wheres.push({ column: "confirmTime", value: endTime, op: "lt" });

    }
    //console.log("wheres:", wheres);
    // 分页查询
    const res = Process(
      "models.hv3.log.TakeConfirm.Paginate",
      {
        wheres,
        orders: [{ column: "created_at", option: "desc" }],
        withs: {
          user: { query: { select: ["name"] } },
        },
      },
      page,
      pagesize
    );
    //console.log("res:", res);
    // 格式化返回结果
    const data = {
      page: res.page,
      pagesize: res.pagesize,
      total: res.total,
      items: res.data.map((item) => ({
        id: item.id,
        takeDate: item.takeTime,
        takeNum: item.consumeConsumables.length || 0,
        confirmDate: item.confirmTime,
        user: item.userID ? item.user : { name: "" },
        confirmType: item.isObjection == 1,
        description: "",
        // consumeConsumables: item.consumeConsumables,
        // isObjection: item.isObjection,
      })),
    };

    return Process("scripts.return.Success", data, "查询成功");
  } catch (e) {
    log.Error("确认记录查询失败 | 参数: %j | 错误: %v", params, e.stack);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getTakeOrReturnConfirmRecordDetailByID(id) {
  try {
    // 参数校验
    if (!id || !Number.isInteger(Number(id))) {
      throw new Error("无效的记录ID");
    }
    // 查询主记录
    const record = Process("models.hv3.log.TakeConfirm.Find", id, {});
    if (!record) {
      throw new Error("记录不存在");
    }
    console.log("record:", record);
    const ids = record.consumeConsumables || [];
    if (!Array.isArray(ids)) {
      throw new Error("保存取用归还id字段不是数组");
    }
    const takeReturnList = Process(
      "models.hv3.log.take_and_return_detail.Get",
      {
        wheres: [{ column: "id", value: ids, op: "in" }],
        withs: {
          operationRecord: {
            query: {
              withs: {
                user: { query: { select: ["name"] } },
              },
              select: ["id"],
            },
          },
        },
        limit: 10000,
      }
    );
    console.log("takeReturnList:", takeReturnList);

    const data = {
      items: takeReturnList.map((item) => {
        return {
          id: item.id,
          rfid: item.rfid,
          batch: item.batch,
          code: item.code,
          name: item.name,
          spec: item.spec,
          manufacturer: item.manufacturer,
          brand: item.brand,
          unit: item.unit || "",
          number: item.number,
          user: item.user || { name: "" },
          operationType: item.type,
          operationDate: item.created_at,
        };
      }),
    };
    return Process("scripts.return.Success", data, "查询成功");
  } catch (e) {
    log.Error("记录详情查询失败 | ID: %s | 错误: %v", id, e.stack);
    return Process(
      "scripts.return.Error",
      null,
      e.message.includes("无效") ? 400 : 500,
      `异常:${e.message}`
    );
  }
}
function testComfirmOrder() {
  const id = 1;
  const takeConfirm = Process(
    "models.hv3.log.TakeConfirm.Find",
    4, {}
  );
  console.log("takeConfirm:", takeConfirm);

}
// 确认取用单（功能已禁用，仅保留接口占位）
function confirmOrDenyTakeAndReturn(params) {
  return Process(
    "scripts.return.Error",
    null,
    400,
    "取用/归还确认功能已禁用，请不要再调用此接口"
  );
}
function getTakeAndReturnConfirmList(params) {
  try {
    if (
      !params.page ||
      params.page < 1 ||
      !params.pagesize ||
      params.pagesize < 1
    ) {
      throw new Error("分页参数异常");
    }
    const page = Math.max(1, parseInt(params.page || 1));
    const pagesize = Math.min(1000, parseInt(params.pagesize || 10));

    console.log("params:", params);
    const previousDate = params.previousDate;
    if (!previousDate) {
      throw new Error("缺少必要参数：previousDate");
    }
    // 新增日期格式校验（YYYY-MM-DD格式）
    if (!/^\d{4}-\d{2}-\d{2}$/.test(previousDate)) {
      throw new Error("参数格式错误：previousDate 应为YYYY-MM-DD格式");
    }
    // 构建日期范围条件
    // const startDate = new Date(previousDate);
    // startDate.setHours(0, 0, 0, 0);

    // const endDate = new Date(previousDate);
    // endDate.setHours(23, 59, 59, 999);

    const type = params.type; //take or return
    // const wheres = [
    //   {
    //     column: "created_at",
    //     op: "gt",
    //     value: startDate,
    //   },
    //   {
    //     column: "created_at",
    //     op: "lt",
    //     value: endDate,
    //   },
    // ];
    // 查询操作日志
    const res = Process("models.hv3.log.inbound_and_return_detail.get", {});

    const confirmItem = Process("models.hv3.log.TakeConfirm.Get", {
      wheres: [
        {
          column: "takeTime",
          value: previousDate,
        },
      ],
    })[0];
    if (!confirmItem) {
      throw new Error("未找到对应日期的确认操作记录");
    }
    const id = confirmItem.id;
    const ids = confirmItem.consumeConsumables || [];
    const list = Process("models.hv3.log.take_and_return_detail.get", {
      wheres: [
        {
          column: "id",
          value: ids,
          op: "in",
        },
      ],
      withs: {
        operationRecord: {
          query: {
            withs: {
              user: { query: { select: ["id", "name"] } },
            },
          },
        },
      },
      limit: 20000,
    });
    //分组
    const groupMap = new Map();
    list.forEach((item) => {
      // 安全取值操作符防止undefined
      const key = `${item.user?.id ?? 0}_${item.code}_${item.batch}_${item.type ?? "default"
        }`;
      console.log("key:", key);
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          rfid: item.rfid,
          name: item.name,
          code: item.code,
          brand: item.brand,
          spec: item.spec,
          manufacturer: item.manufacturer,
          unit: item.unit || "",
          batch: item.batch,
          type: item.type,
          created_at: item.created_at,
          userName: item.user.name,
          number: 0,
          expiryDate: "",
          inboundTime: "",
        });
      }
      groupMap.get(key).number++;
    });
    //排序
    const orderbyName = "takeUserName"; //分有code、rfid、batch
    const orderbyDirection = "asc"; //分有asc、desc
    // 优化日志输出格式
    //console.log("当前分组状态:", JSON.stringify([...groupMap], null, 2));
    let resData = Array.from(groupMap.values());
    // 调用排序方法
    sortByField(resData, orderbyName, orderbyDirection);
    //统计take 和 return 的数量
    const takeNum = resData.reduce((total, item) => {
      return item.type == "take" ? total + (item.number || 0) : total;
    }, 0);
    const returnNum = resData.reduce((total, item) => {
      return item.type == "return" ? total + (item.number || 0) : total;
    }, 0);
    if (type) {
      resData = resData.filter((item) => item.type == type);
    }
    const data = paginateResults(resData, page, pagesize);
    console.log("data:", data);

    // 【性能优化】批量查询入库明细，替代逐条SQL查询
    const rfidsToQuery = data.items.map(item => item.rfid).filter(Boolean);
    let inboundDetailMap = new Map();
    if (rfidsToQuery.length > 0) {
      const query = new Query("default");
      const placeholders = rfidsToQuery.map(() => '?').join(',');
      const inboundDetails = query.Get({
        sql: {
          stmt: `SELECT rfid, expiryDate, created_at FROM inboundAndReturnDetail WHERE rfid IN (${placeholders}) ORDER BY id DESC`,
          args: rfidsToQuery,
        },
      }) || [];
      // 只保留每个RFID的最新一条记录
      inboundDetails.forEach(detail => {
        if (detail.rfid && !inboundDetailMap.has(detail.rfid)) {
          inboundDetailMap.set(detail.rfid, detail);
        }
      });
    }

    // 填充入库明细信息
    data.items.forEach((item) => {
      const rfid = item.rfid;
      if (rfid) {
        const inboundDetailObj = inboundDetailMap.get(rfid);
        if (inboundDetailObj) {
          item.expiryDate = inboundDetailObj.expiryDate || "";
          item.inboundTime = inboundDetailObj.created_at || "";
        }
      }
    });

    data.takeNum = takeNum;
    data.returnNum = returnNum;
    // console.log("data:", data);
    // 返回操作记录lis
    const returnData = {
      ...data,
      takeNum,
      returnNum,
      id,
    };
    return Process("scripts.return.Success", returnData, "操作记录查询成功");
  } catch (e) {
    log.Error("%v", "查询操作记录失败:" + e);
    console.log(e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

//获取退库单
/**
 * 
 * @param {*} type get or update  get:获取退库单数据，update:更新退库单数据
 * @returns 
 */
function getReturnStockOrder(type = "get") {
  try {

    if (type == "update") {
      console.log("开始更新退库单");
      Process("scripts.hv3.schedules.spdPendingOrder.updateReturnOrder")
    }

    const query = new Query("default");

    const returnOrderList = Process("models.hv3.stock.return_order.Get", {
      wheres: [
        {
          column: "type",
          value: "pending",
        },
      ],
    });

    if (returnOrderList.length === 0) {
      return Process("scripts.return.Success", [], "暂无处理退库单");
    }

    // 【性能优化】收集所有RFID，批量查询库存，替代N+1逐条查询
    const allRfids = [];
    returnOrderList.forEach((order) => {
      let rfids = order.rfids;
      if (!Array.isArray(rfids)) {
        try { rfids = JSON.parse(rfids); } catch (e) { rfids = []; }
      }
      if (Array.isArray(rfids)) {
        rfids.forEach(rfid => { if (rfid) allRfids.push(rfid); });
      }
    });

    // 批量查询所有RFID的库存信息
    let inventoryMap = new Map();
    if (allRfids.length > 0) {
      const uniqueRfids = [...new Set(allRfids)];
      const inventoryItems = Process("models.hv3.stock.inventory.Get", {
        wheres: [{ column: "rfid", value: uniqueRfids, op: "in" }],
        limit: uniqueRfids.length
      }) || [];
      inventoryItems.forEach(item => {
        if (item.rfid) inventoryMap.set(item.rfid, item);
      });
    }

    // 组装返回数据（使用预取的库存信息）
    let data = [];
    returnOrderList.forEach((order) => {
      let arrGoods = [];
      let rfids = order.rfids;

      if (!Array.isArray(rfids)) {
        try { rfids = JSON.parse(rfids); } catch (e) { rfids = []; }
      }

      if (Array.isArray(rfids)) {
        rfids.forEach((rfid) => {
          const inboundDetail = inventoryMap.get(rfid);

          arrGoods.push({
            id: inboundDetail?.id || 0,
            rfid: rfid,
            batch: inboundDetail?.batch || "",
            code: inboundDetail?.code || "",
            name: inboundDetail?.name || "未知耗材",
            spec: inboundDetail?.spec || "",
            manufacturer: inboundDetail?.manufacturer || "",
            brand: inboundDetail?.brand || "",
            unit: inboundDetail?.unit || "",
            number: 1,
          });
        });
      }

      data.push({
        orderNo: order.orderNo || "",
        create_At: order.created_at || "",
        warehouse: order.destination || "",
        items: arrGoods,
      });
    });

    return Process("scripts.return.Success", data, "退库单数据获取成功");
  } catch (e) {
    log.Error("%v", "获取退库单数据失败:" + e.message);
    return Process(
      "scripts.return.Error",
      e.message,
      500,
      "获取退库单数据失败"
    );
  }
}

// 测试获取有单退库数据
function testGetHasOrderReturnOrder() {
  return getReturnStockOrder("update");
}

//提交有单退库
function hasOrderOutbound(params) {
  try {
    if (!params.orderNo || !params.items?.length || !params.userID) {
      throw new Error("缺少必要参数：orderNo或items");
    }
    if (params.type && params.type !== "hasOrder") {
      throw new Error("参数错误：type有误，只能处理有单退库");
    }
    // 目标位置（供应商/逻辑位置）可选：
    // - 若提供 target_location_id，则作为退库目标位置写入账本；
    // - 若缺省，则默认使用当前库存所在地点，确保不会因缺少地点导致退库失败。
    // 验证订单有效性
    const order = Process("models.hv3.stock.return_order.Get", {
      wheres: [{ column: "orderNo", value: params.orderNo }],
      limit: 1,
    })[0];
    console.log("order:", order);

    if (!order) {
      throw new Error(`订单${params.orderNo}不存在`);
    }
    //比较订单号中的RFIDS与items的RFIDS是否一致
    // order.rfids 是"["RFID001234567890"]"
    const orderRfids = JSON.parse(order.rfids);
    // items 是[{ rfid: "RFID001234567890", cabinetID: 1 }]将rfid 提取出来
    const itemsRfids = params.items.reduce((prev, cur) => {
      return prev.concat(cur.rfid);
    }, []);

    //比较两个数组是否完全相同
    compareRfidLists(orderRfids, itemsRfids);
    const cabinetID = params.items[0].cabinetID || 0;

    Process("models.hv3.stock.return_order.Update", order.id, {
      cabinetID: cabinetID,
      type: "completed",
      operatorID: params.userID,
    });
    const created_at = params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

    //构造出库记录{ userID, orderType, items, cabinetID, operationType, reason = "" }

    const records = Process("models.hv3.log.inbound_and_return_detail.Get", {
      wheres: [{ column: "rfid", value: orderRfids, op: "in" }],
      limit: orderRfids.length
    });

    // 优化点2：使用Map加速查找
    const rfidMap = new Map(records.map(item => [item.rfid, item]));

    // 优化点3：单次遍历验证
    const items = orderRfids.map(rfid => {
      const item = rfidMap.get(rfid);
      if (!item) {
        throw new Error(`rfid:${rfid} 耗材在有单退库中不存在，无法处理没有上架的耗材`);
      }
      return item;
    });

    const data = {
      userID: params.userID,
      orderType: 1, //hasOrder
      items: items,
      cabinetID: cabinetID,
      operationType: "return",
      closeDoorTime: params?.closeDoorTime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
      openDoorTime: params?.openDoorTime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
      reason: "",
      created_at
    };

    // 批量创建出库记录
    const res = Process(
      "scripts.hv3.log.operation.addInBoundAndReturnLog",
      data
    );
    const _map = (res && res.data && res.data.detailIdsByRfid) ? res.data.detailIdsByRfid : {};

    // 归档 + 账本 + 删除库存
    const rfids = items.map(item => item.rfid).filter(Boolean);
    if (rfids.length > 0) {
      // 读取快照
      const stocks = Process('models.hv3.stock.inventory.Get', { wheres: [{ column: 'rfid', value: rfids, op: 'in' }] })
      const map = new Map((stocks||[]).map(s => [s.rfid, s]))
      items.forEach(item => {
        const snap = map.get(item.rfid) || {}
        try {
          const fromLocStr = String(snap.current_location_id || snap.operatingRoomID || snap.cabinetID || '');
          const toLocStr = (params.target_location_id != null && String(params.target_location_id).trim().length > 0)
            ? String(params.target_location_id)
            : fromLocStr;

          Process('models.hv3.stock.inventory_archive.Create', {
            rfid: item.rfid,
            name: snap.name || item.name || '',
            code: snap.code || item.code || '',
            batch: snap.batch || item.batch || '',
            manufacturer: snap.manufacturer || item.manufacturer || '',
            brand: snap.brand || item.brand || '',
            unit: snap.unit || item.unit || '',
            archived_at: created_at,
            location_from_id: fromLocStr,
            location_to_id: toLocStr,
            operator_id: Number(params.userID) || null,
            device_id: null,
            snapshot: JSON.stringify(snap)
          })
          // movement：ReturnSupplier，log_source_id 指向 inbound_and_return_detail&detailId
          const _src = _map?.[item.rfid] ? `inbound_and_return_detail&${_map[item.rfid]}` : null;
          if (_src) {
            const existed = Process('models.hv3.stock.stock_movement.Get', { wheres: [{ column: 'log_source_id', value: _src }], limit: 1 })[0];
            if (existed) return;
          }
          Process('models.hv3.stock.stock_movement.Create', {
            rfid: item.rfid,
            operation_type: 'ReturnSupplier',
            status_from: snap.status || snap.type || 'inStock',
            status_to: 'returnedToSupplier',
            location_from_id: fromLocStr,
            location_to_id: toLocStr,
            operator_id: Number(params.userID) || null,
            device_id: null,
            log_source_id: _src
          })
        } catch (e) {
          log.Error('有单退库归档/账本写入失败: %v', e.message)
        }
      })
      Process("models.hv3.stock.inventory.DestroyWhere", {
        wheres: [{ column: "rfid", value: rfids, op: "in" }]
      });
    }

    // 向spd 提交有单退库数据（根据业务策略关闭）
    try {
      const cfg = Process("models.hv3.setting.business.Get", {})[0] || {};
      const disabled = (cfg.disableHasOrderSpdPush === true) || (cfg.disableHasOrderSpdPush === 1) || (cfg.disableHasOrderSpdPush === "true");
      if (disabled || cfg.disableHasOrderSpdPush === undefined) {
        log.Info("%v", "有单退库SPD推送已关闭，跳过外部上报");
      } else {
        // 占位：如需恢复时再补回具体构造与调用
        log.Info("%v", "有单退库SPD推送开关为开启，但根据策略当前不推送（占位）");
      }
    } catch (e) {
      log.Error("有单退库SPD推送关闭检查异常:%v", e.message);
    }


    return Process("scripts.return.Success", "退库操作成功");
  } catch (e) {
    log.Error(`提交有单退库失败:${e.message}`);
    console.log(e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
/**
 * 严格比较两个RFID数组是否完全相同（顺序和内容完全一致）
 * @param {Set} orderRfids - 原始RFID数组
 * @param {Set} itemsRfids - 需要比较的RFID数组
 * @returns {boolean} 是否完全匹配
 */
function compareRfidLists(orderRfids, itemsRfids) {
  // 长度优先检查 这两是数组
  if (!Array.isArray(orderRfids) || !Array.isArray(itemsRfids)) {
    throw new Error("输入参数必须为数组");
  }

  if (orderRfids.length !== itemsRfids.length) {
    throw new Error("数组长度不一致");
  }

  // 逐项严格比对
  orderRfids.forEach((rfid) => {
    if (!itemsRfids.includes(rfid)) {
      throw new Error(`rfid:${rfid} 不在itemsRfids中`);
    }
  });

  return true;
}
function wzhTest() {
  const query = new Query("default");
  //use statement
  const logId = 1;
  query.Get({
    sql: {
      stmt: "delete from TakeAndReturnLogDetail WHERE id =?",
      args: [logId],
    },
  });
  console.log("ok");
}
