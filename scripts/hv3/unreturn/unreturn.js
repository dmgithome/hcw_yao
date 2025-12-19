//获取取用未归还预警列表
function getTimeoutUnreturnedConsumables(params) {
  try {
    const { page, pagesize } = params;
    if (!page || page < 1 || !pagesize || pagesize < 1) {
      throw new Error("分页参数异常");
    }

    const result = getTimeoutUnreturnedConsumablesByCondition(params);
    const list = result.list || [];

    const paginate = paginateResults(list, page, pagesize);
    const data = {
      page: paginate.page,
      pagesize: paginate.pagesize,
      total: paginate.total,
      maxDurationMinutes: result.maxDurationMinutes,
      locationAgg: result.locationAgg,
      userAgg: result.userAgg,
      items: paginate.items.map((item) => {
        return {
          id: item.id,
          name: item.name,
          code: item.code,
          spec: item.spec,
          manufacturer: item.manufacturer,
          rfid: item.rfid,
          batch: item.batch,
          time: item.takeTime,
          durationMinutes: item.durationMinutes,
          location: {
            id: item.current_location_id,
            name: item.locationName,
          },
          number: item.number,
          user: {
            id: item.userID,
            name: item.userName,
          },
        };
      }),
    };
    return Process("scripts.return.Success", data, "获取取用未归还的记录成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
//按条件查询取用未归还的记录
function getTimeoutUnreturnedConsumablesByCondition(params) {
  const {
    userID,
    userIds,
    name,
    code,
    rfid,
    keyword,
    date,
    locationIds,
    durationType,
  } = params;
  console.log("获取取用未归还的记录");

  let wheres = `where a.status = 'taken'`;
  if (rfid) {
    wheres += ` AND a.rfid LIKE '%${rfid}%'`;
  }
  if (keyword) {
    wheres += ` AND (a.rfid LIKE '%${keyword}%' OR a.name LIKE '%${keyword}%' OR a.code LIKE '%${keyword}%')`;
  }
  if (locationIds && Array.isArray(locationIds) && locationIds.length > 0) {
    const locStr = locationIds.map((id) => `'${id}'`).join(",");
    wheres += ` AND a.current_location_id IN (${locStr})`;
  }
  if (name) {
    wheres += ` AND a.name LIKE '%${name}%'`;
  }
  if (code) {
    wheres += ` AND a.code LIKE '%${code}%'`;
  }
  const query = new Query("default");
  const sql = `select a.* from inventory a ${wheres} order by a.created_at desc`;
  const list = query.Get({
    sql: {
      stmt: sql,
      args: [],
    },
  });
  if (list.length == 0) {
    return {
      list: [],
      maxDurationMinutes: 0,
      locationAgg: [],
      userAgg: [],
    };
  }
  console.log("list:", list.length);
  console.log("查找未归还的人");

  // 批量查询所有RFID的最新取用记录
  const rfids = list.map((item) => "'" + item.rfid + "'");
  const rfidsStr = rfids.join(",");

  // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
  let dateFilter = "";
  if (date && date.length === 2) {
    const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
    const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
    dateFilter = ` AND a.created_at BETWEEN '${startTime}' AND '${endTime}'`;
  }

  const batchSql = `
    WITH latest_take AS (
      SELECT a.rfid,b.operatorId as userID, u.name as userName, a.created_at as takeTime,
        ROW_NUMBER() OVER(PARTITION BY a.rfid ORDER BY a.created_at DESC) as rn
      FROM TakeAndReturnLogDetail a
      LEFT JOIN TakeAndReturnLog b ON a.operationRecordId = b.id
      LEFT JOIN admin_user u ON b.operatorId = u.id
      WHERE a.rfid IN (${rfidsStr})  AND a.type = 'take'${dateFilter}
    )
    SELECT * FROM latest_take WHERE rn = 1
  `;

  const userMap = new Map(
    query
      .Get({
        sql: {
          stmt: batchSql,
          args: [],
        },
      })
      .map((record) => [record.rfid, record])
  );
  console.log("userMap:", userMap.size);
  userMap.forEach((value, key) => {
    console.log(`key: ${key}, value: ${value.userName} ,${value.userID}`);
  });

  let resData = list.map((item) => ({
    ...item,
    userName: userMap.get(item.rfid)?.userName || "未知用户",
    userID: userMap.get(item.rfid)?.userID || null,
    takeTime: userMap.get(item.rfid)?.takeTime || null,
  }));

  // 地点名称映射
  try {
    const locIds = Array.from(
      new Set((resData || []).map((it) => it.current_location_id).filter(Boolean))
    );
    if (locIds.length) {
      const locations = Process("models.hv3.stock.locations.Get", {
        select: ["id", "name"],
        wheres: [{ column: "id", value: locIds, op: "in" }],
        limit: locIds.length,
      });
      const locMap = new Map(
        (locations || []).map((l) => [String(l.id), l.name])
      );
      resData = resData.map((it) => ({
        ...it,
        locationName: locMap.get(String(it.current_location_id)) || "",
      }));
    } else {
      resData = resData.map((it) => ({ ...it, locationName: "" }));
    }
  } catch (_) {
    resData = resData.map((it) => ({ ...it, locationName: it.locationName || "" }));
  }

  // 仅允许取用时间存在的记录参与时间计算和筛选
  const now = new Date();
  resData = resData.map((item) => {
    const durationMinutes =
      item.takeTime != null ? Math.floor((now - new Date(item.takeTime)) / 60000) : null;
    return { ...item, durationMinutes };
  });

  if (date && date.length === 2) {
    // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
    const startTime = date[0].includes(' ') ? date[0] : `${date[0]}T00:00:00`;
    const endTime = date[1].includes(' ') ? date[1].replace(' ', 'T') : `${date[1]}T23:59:59`;
    const start = new Date(startTime.replace(' ', 'T'));
    const end = new Date(endTime);
    resData = resData.filter(
      (item) =>
        item.takeTime &&
        new Date(item.takeTime) >= start &&
        new Date(item.takeTime) <= end
    );
  }

  const durationMap = {
    ge6h: 360,
    ge12h: 720,
    ge24h: 1440,
  };
  if (durationType && durationMap[durationType]) {
    const threshold = durationMap[durationType];
    resData = resData.filter(
      (item) => item.durationMinutes != null && item.durationMinutes >= threshold
    );
  }

  const userFilterIds =
    (userIds && Array.isArray(userIds) && userIds.length > 0
      ? userIds
      : userID
      ? [userID]
      : []);
  if (userFilterIds.length) {
    resData = resData.filter((item) => userFilterIds.includes(item.userID));
  }

  const maxDurationMinutes = resData
    .filter((it) => it.durationMinutes != null)
    .reduce((max, it) => Math.max(max, it.durationMinutes), 0);

  const locationAggMap = new Map();
  resData.forEach((it) => {
    const key = String(it.current_location_id || "");
    if (!locationAggMap.has(key)) {
      locationAggMap.set(key, {
        id: it.current_location_id,
        name: it.locationName || "",
        count: 0,
      });
    }
    locationAggMap.get(key).count += 1;
  });

  const userAggMap = new Map();
  resData.forEach((it) => {
    const key = String(it.userID || "");
    if (!userAggMap.has(key)) {
      userAggMap.set(key, {
        id: it.userID,
        name: it.userName || "",
        count: 0,
      });
    }
    userAggMap.get(key).count += 1;
  });

  return {
    list: resData,
    maxDurationMinutes,
    locationAgg: Array.from(locationAggMap.values()),
    userAgg: Array.from(userAggMap.values()),
  };
}
//根据用户ID获取超时未归还耗材数量
function getOverTimeUnreturnNumberByID(ID) {
  try {
    if (!ID) {
      throw new Error("用户ID不能为空");
    }
    //1、查看系统设置是否开启取用超时未归还提醒功能
    const businessSetting = Process("models.hv3.setting.business.Get", {})[0];
    if (!businessSetting) throw new Error("系统业务设置不存在，请先设置");
    if (!businessSetting.isEnableTakeUnreturnWarning)
      throw new Error("取用超时未归还提醒功能未开启");
    //2、按照用户ID查询取用未归还的记录
    const param = {
      userID: ID,
      name: null,
      code: null,
      date: null,
      durationType: null,
    };
    console.log("param: %s", param);
    const result = getTimeoutUnreturnedConsumablesByCondition(param);
    const data = { number: (result.list || []).length };
    return Process("scripts.return.Success", data, "操作成功");
  } catch (e) {
    log.Error(
      "%v",
      "获取取用/根据用户ID获取超时未归还耗材数量失败:" + e.message
    );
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
