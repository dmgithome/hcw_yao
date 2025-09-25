//获取取用未归还预警列表
function getTimeoutUnreturnedConsumables(params) {
  try {
    const { page, pagesize, date } = params;
    if (!page || page < 1 || !pagesize || pagesize < 1) {
      throw new Error("分页参数异常");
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
    }
    const list = getTimeoutUnreturnedConsumablesByCondition(params);
    if (list.length === 0) {
      return { status: 200, message: "暂无未归还数据", data: null };
    }
    const paginate = paginateResults(list, page, pagesize);
    const data = {
      page: paginate.page,
      pagesize: paginate.pagesize,
      total: paginate.total,
      items: paginate.items.map((item) => {
        return {
          id: item.id,
          name: item.name,
          code: item.code,
          spec: item.spec,
          manufacturer: item.manufacturer,
          rfid: item.rfid,
          batch: item.batch,
          time: item.created_at,
          cabinetName: item.cabinetName,
          number: item.number,
          user: {
            name: item.userName,
          },
          cabinet: {
            name: item.cabinetName,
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
  const { userID, cabinetID, name, code, rfid, date } = params;
  console.log("获取取用未归还的记录");

  let wheres = `where a.type = 'outOfStock'`;
  if (rfid) {
    wheres += ` AND a.rfid LIKE '%${rfid}%'`;
  }

  if (cabinetID) {
    wheres += ` AND a.cabinetID = ${cabinetID}`;
  }
  if (name) {
    wheres += ` AND a.name LIKE '%${name}%'`;
  }
  if (code) {
    wheres += ` AND a.code = '%${code}%'`;
  }
  if (date && date.length === 2) {
    wheres += ` AND a.created_at BETWEEN '${date[0]} 00:00:00' AND '${date[1]} 23:59:59'`;
  }
  //console.log("wheres:", wheres);
  const query = new Query("default");
  const sql = `select a.*,c.name as cabinetName from inventory a left join cabinet c on a.cabinetID=c.id ${wheres} order by a.created_at desc`;
  //tod
  const list = query.Get({
    sql: {
      stmt: sql,
      args: [],
    },
  });
  //上面拿到的是未归还的记录，但不包括拿出的人，所以需要再查一下
  //根据未归还的记录的rfid去查询
  //拿到rfid后，再去查询
  if (list.length == 0) return [];
  console.log("list:", list.length);
  console.log("查找未归还的人");

  // 批量查询所有RFID的最新取用记录
  const rfids = list.map((item) => "'" + item.rfid + "'");
  const rfidsStr = rfids.join(",");
  const batchSql = `
    WITH latest_take AS (
      SELECT a.rfid,b.operatorId as userID, u.name as userName,
        ROW_NUMBER() OVER(PARTITION BY a.rfid ORDER BY a.created_at DESC) as rn
      FROM TakeAndReturnLogDetail a
      LEFT JOIN TakeAndReturnLog b ON a.operationRecordId = b.id
      LEFT JOIN admin_user u ON b.operatorId = u.id
      WHERE a.rfid IN (${rfidsStr})  AND a.type = 'take'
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
  // 打印userMap
  // 合并用户名称到原列表
  const resData = list.map((item) => ({
    ...item,
    userName: userMap.get(item.rfid)?.userName || "未知用户",
    userID: userMap.get(item.rfid)?.userID || null,
  }));
  if (userID) {
    //过滤
    let res = resData.filter((item) => item.userID == userID);
    //console.log("res:", res.length);
    return res;
  }

  return resData;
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
      cabinetID: null,
      name: null,
      code: null,
      date: null,
    };
    console.log("param: %s", param);
    const list = getTimeoutUnreturnedConsumablesByCondition(param);
    const data = { number: list.length };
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
