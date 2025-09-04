function getHomepage() {
  try {
    // 获取所有库存信息
    //从入库表和取还表中获取今天的入库和出库订单
    let today = getYesterday();
    let startDay = today + " 00:00:00";
    let endDay = today + " 23:59:59";

    // 暂时不计算
    // let { suppliesList, hasAppWithoutReplList } = Process(
    //   "scripts.hv3.schedules.autoApply.getStockStatus"
    // );

    //定义返回的对象
    let todayInbound = getTodayInbound(startDay, endDay);
    let todayOutbound = getTodayOutbound(startDay, endDay);
    let inventoryAlert = {
      consumableTypeCount: 0 //suppliesList.length + hasAppWithoutReplList.length,
    };
    let nearExpiryAlert = getNearExpiryAlert();

    let items = GoodsTypeTop4();

    const data = {
      todayInbound,
      todayOutbound,
      inventoryAlert,
      nearExpiryAlert,
      items,
    };
    return Process("scripts.return.Success", data, "获取低值柜首页信息成功");
  } catch (e) {
    log.Error("%v", "获取低值柜首页信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getInboundList() {
  const query = new Query("default");
  const data = query.Get({
    sql: {
      stmt: "SELECT * FROM inboundAndReturnDetail order by id desc LIMIT 4",
      args: [],
    },
  });
  return data;
}
//分组统计（优化版本：直接在SQL中按code分组统计，减少数据库访问）
function GoodsTypeTop4() {
  const query = new Query("default");

  // 优化：直接在SQL中按code分组统计，并关联获取picture和price信息
  const list = query.Get({
    sql: {
      stmt: `SELECT
               a.code,
               a.name,
               a.unit,
               COUNT(*) as number,
               b.picture,
               b.salePrice
             FROM inventory a
             LEFT JOIN LocationDictionary b ON a.dictionaryID = b.id
             WHERE a.type = 'inStock'
             GROUP BY a.code, a.name, a.unit, b.picture, b.salePrice
             ORDER BY COUNT(*) DESC`,
      args: [],
    },
  });

  // 直接格式化返回结果，无需额外的分组处理
  const formattedItems = list.map((item) => {
    return {
      name: item.name,
      number: item.number,
      picture: item.picture || "",
      unit: item.unit || "",
      price: item.salePrice || 0, // 添加价格信息
    };
  });

  // console.log("全部商品:", formattedItems);
  return formattedItems; // 返回处理后的数组
}
// 优化：直接在SQL中统计近效期预警信息
function getNearExpiryAlert() {
  const query = new Query("default");

  // 优化：直接在SQL中按code分组统计，避免在应用层去重和计数
  const result = query.Get({
    sql: {
      stmt: `SELECT
               COUNT(DISTINCT code) as consumableTypeCount,
               COUNT(*) as totalNum
             FROM inventory
             WHERE type='inStock' AND expiryStatus='nearExpiry'`,
      args: [],
    },
  });

  // 直接返回统计结果，无需额外处理
  return {
    consumableTypeCount: result[0]?.consumableTypeCount || 0,
    totalNum: result[0]?.totalNum || 0,
  };
}
// 优化：直接在SQL中统计今日入库信息，包含耗材种类、数量和金额
function getTodayInbound(startDay, endDay) {
  // console.log("入库时间：", startDay, endDay);
  const query = new Query("default");

  // 优化：直接在SQL中统计，关联字典表获取价格信息
  const result = query.Get({
    sql: {
      stmt: `SELECT
               COUNT(DISTINCT a.code) as consumableTypeCount,
               COUNT(*) as totalNum,
               COALESCE(SUM(COALESCE(b.salePrice, 0)), 0) as price
             FROM inboundAndReturnDetail a
             LEFT JOIN LocationDictionary b ON a.code = b.subCode
             WHERE a.created_at BETWEEN ? AND ?`,
      args: [startDay, endDay],
    },
  });

  return {
    consumableTypeCount: result[0]?.consumableTypeCount || 0,
    totalNum: result[0]?.totalNum || 0,
    price: result[0]?.price || 0,
  };
}
// 优化：直接在SQL中统计今日出库信息，包含耗材种类、数量和金额
function getTodayOutbound(startDay, endDay) {
  // console.log("出库时间：", startDay, endDay);
  const query = new Query("default");

  // 优化：直接在SQL中统计，关联字典表获取价格信息
  const result = query.Get({
    sql: {
      stmt: `SELECT
               COUNT(DISTINCT a.code) as consumableTypeCount,
               COUNT(*) as totalNum,
               COALESCE(SUM(COALESCE(b.salePrice, 0)), 0) as price
             FROM TakeAndReturnLogDetail a
             LEFT JOIN LocationDictionary b ON a.code = b.subCode
             WHERE a.type='take' AND a.created_at BETWEEN ? AND ?`,
      args: [startDay, endDay],
    },
  });

  return {
    consumableTypeCount: result[0]?.consumableTypeCount || 0,
    totalNum: result[0]?.totalNum || 0,
    price: result[0]?.price || 0,
  };
}
// 注意：returnTodayInfo 和 getGoodsPrice 函数已被优化的SQL查询替代，不再需要
function getYesterday() {
  const yesterday = new Date();
  const year = yesterday.getFullYear();
  const month = String(yesterday.getMonth() + 1).padStart(2, "0"); // 月份补零
  const day = String(yesterday.getDate()).padStart(2, "0"); // 日期补零

  return `${year}-${month}-${day}`;
}
