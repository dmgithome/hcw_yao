//获取取用未归还预警列表
function getTimeoutUnreturnedConsumables(params) {
  try {
    const { page, pagesize } = params;
    if (!page || page < 1 || !pagesize || pagesize < 1) {
      throw new Error("分页参数异常");
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.max(1, parseInt(pagesize, 10) || 10);
    const now = new Date();

    const result = queryTimeoutUnreturnedConsumablesByCondition(params, pageNum, pageSize, now);

    const data = {
      page: pageNum,
      pagesize: pageSize,
      total: result.total,
      maxDurationMinutes: result.maxDurationMinutes,
      locationAgg: result.locationAgg,
      userAgg: result.userAgg,
      items: (result.rows || []).map((item) => {
        const durationMinutes =
          item.takeTime != null
            ? Math.floor((now - new Date(item.takeTime)) / 60000)
            : null;
        return {
          id: item.id,
          name: item.name,
          code: item.code,
          spec: item.spec,
          manufacturer: item.manufacturer,
          rfid: item.rfid,
          batch: item.batch,
          time: item.takeTime,
          durationMinutes,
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

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}

function formatDateTime(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return (
    dt.getFullYear() +
    "-" +
    pad2(dt.getMonth() + 1) +
    "-" +
    pad2(dt.getDate()) +
    " " +
    pad2(dt.getHours()) +
    ":" +
    pad2(dt.getMinutes()) +
    ":" +
    pad2(dt.getSeconds())
  );
}

function buildInPlaceholders(values) {
  const arr = Array.isArray(values) ? values : [];
  return arr.map(() => "?").join(",");
}

function buildTimeoutUnreturnedCte(params, now) {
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
  } = params || {};

  // inventory filters
  const invWhere = ["a.status = 'taken'"];
  const invArgs = [];
  if (rfid) {
    invWhere.push("a.rfid LIKE ?");
    invArgs.push(`%${rfid}%`);
  }
  if (keyword) {
    invWhere.push("(a.rfid LIKE ? OR a.name LIKE ? OR a.code LIKE ?)");
    invArgs.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  if (locationIds && Array.isArray(locationIds) && locationIds.length > 0) {
    const locs = locationIds.map((id) => String(id));
    invWhere.push(`a.current_location_id IN (${buildInPlaceholders(locs)})`);
    invArgs.push(...locs);
  }
  if (name) {
    invWhere.push("a.name LIKE ?");
    invArgs.push(`%${name}%`);
  }
  if (code) {
    invWhere.push("a.code LIKE ?");
    invArgs.push(`%${code}%`);
  }

  // take log filters
  const takeWhere = ["d.type = 'take'"];
  const takeArgs = [];
  const hasDate = date && Array.isArray(date) && date.length === 2;
  if (hasDate) {
    const startTime = date[0].includes(" ") ? date[0] : `${date[0]} 00:00:00`;
    const endTime = date[1].includes(" ") ? date[1] : `${date[1]} 23:59:59`;
    takeWhere.push("d.created_at BETWEEN ? AND ?");
    takeArgs.push(startTime, endTime);
  }

  // final filters (depend on takeTime/userID)
  const finalWhere = [];
  const finalArgs = [];

  if (hasDate) {
    finalWhere.push("t.takeTime IS NOT NULL");
  }

  const durationMap = { ge6h: 360, ge12h: 720, ge24h: 1440 };
  const threshold = durationType && durationMap[durationType] ? durationMap[durationType] : null;
  if (threshold) {
    const cutoff = formatDateTime(new Date(now.getTime() - threshold * 60000));
    finalWhere.push("t.takeTime IS NOT NULL AND t.takeTime <= ?");
    finalArgs.push(cutoff);
  }

  const userFilterIds =
    userIds && Array.isArray(userIds) && userIds.length > 0
      ? userIds
      : userID
      ? [userID]
      : [];
  if (userFilterIds.length) {
    const ids = userFilterIds.map((x) => Number(x)).filter((x) => !isNaN(x));
    if (ids.length) {
      finalWhere.push(`t.userID IN (${buildInPlaceholders(ids)})`);
      finalArgs.push(...ids);
    }
  }

  const cte = `WITH inv AS (
    SELECT a.*
    FROM inventory a
    WHERE ${invWhere.join(" AND ")}
  ),
  latest_take AS (
    SELECT
      d.rfid,
      o.operatorId as userID,
      u.name as userName,
      d.created_at as takeTime,
      ROW_NUMBER() OVER(PARTITION BY d.rfid ORDER BY d.created_at DESC) as rn
    FROM TakeAndReturnLogDetail d
    LEFT JOIN TakeAndReturnLog o ON d.operationRecordId = o.id
    LEFT JOIN admin_user u ON o.operatorId = u.id
    JOIN inv i ON i.rfid = d.rfid
    WHERE ${takeWhere.join(" AND ")}
  ),
  take1 AS (
    SELECT rfid, userID, userName, takeTime
    FROM latest_take
    WHERE rn = 1
  ),
  filtered AS (
    SELECT
      i.*,
      t.userID as userID,
      COALESCE(t.userName, '未知用户') as userName,
      t.takeTime as takeTime,
      COALESCE(loc.name, '') as locationName
    FROM inv i
    LEFT JOIN take1 t ON t.rfid = i.rfid
    LEFT JOIN locations loc ON loc.id = i.current_location_id
    WHERE 1=1${finalWhere.length ? " AND " + finalWhere.join(" AND ") : ""}
  )`;

  const args = [...invArgs, ...takeArgs, ...finalArgs];
  return { cte, args };
}

function queryTimeoutUnreturnedConsumablesByCondition(params, pageNum, pageSize, now) {
  const query = new Query("default");
  const { cte, args } = buildTimeoutUnreturnedCte(params, now);
  const offset = (pageNum - 1) * pageSize;

  const totalRow = query.Get({
    sql: { stmt: `${cte} SELECT COUNT(*) as total FROM filtered`, args }
  })?.[0];
  const total = Number(totalRow?.total || 0);

  if (total === 0) {
    return { total: 0, rows: [], maxDurationMinutes: 0, locationAgg: [], userAgg: [] };
  }

  const rows = query.Get({
    sql: {
      stmt: `${cte}
        SELECT *
        FROM filtered
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?`,
      args: [...args, pageSize, offset]
    }
  }) || [];

  const minRow = query.Get({
    sql: { stmt: `${cte} SELECT MIN(takeTime) as minTakeTime FROM filtered WHERE takeTime IS NOT NULL`, args }
  })?.[0];
  const minTakeTime = minRow?.minTakeTime || null;
  const maxDurationMinutes =
    minTakeTime != null ? Math.floor((now - new Date(minTakeTime)) / 60000) : 0;

  const locationAgg = query.Get({
    sql: {
      stmt: `${cte}
        SELECT current_location_id as id, locationName as name, COUNT(*) as count, MAX(created_at) as sort_key
        FROM filtered
        GROUP BY current_location_id, locationName
        ORDER BY sort_key DESC`,
      args
    }
  }) || [];

  const userAgg = query.Get({
    sql: {
      stmt: `${cte}
        SELECT userID as id, userName as name, COUNT(*) as count, MAX(created_at) as sort_key
        FROM filtered
        GROUP BY userID, userName
        ORDER BY sort_key DESC`,
      args
    }
  }) || [];

  return {
    total,
    rows,
    maxDurationMinutes,
    locationAgg: locationAgg.map((x) => ({ id: x.id, name: x.name, count: x.count })),
    userAgg: userAgg.map((x) => ({ id: x.id, name: x.name, count: x.count })),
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
    const now = new Date();
    const { cte, args } = buildTimeoutUnreturnedCte(param, now);
    const query = new Query("default");
    const totalRow = query.Get({
      sql: { stmt: `${cte} SELECT COUNT(*) as total FROM filtered`, args }
    })?.[0];
    const data = { number: Number(totalRow?.total || 0) };
    return Process("scripts.return.Success", data, "操作成功");
  } catch (e) {
    log.Error(
      "%v",
      "获取取用/根据用户ID获取超时未归还耗材数量失败:" + e.message
    );
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
