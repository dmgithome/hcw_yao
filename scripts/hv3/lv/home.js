function getHomepage() {
  try {
    // 获取所有库存信息
    //从入库表和取还表中获取今天的入库和出库订单
    let today = getYesterday();
    let startDay = today + " 00:00:00";
    let endDay = today + " 23:59:59";

    let { suppliesList, hasAppWithoutReplList } = Process(
      "scripts.hv3.schedules.autoApply.getStockStatus"
    );
    
    //定义返回的对象
    let todayInbound = getTodayInbound(startDay, endDay);
    let todayOutbound = getTodayOutbound(startDay, endDay);
    let inventoryAlert = {
      consumableTypeCount: suppliesList.length+hasAppWithoutReplList.length,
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
//分组统计
function GoodsTypeTop4() {
  const query = new Query("default");
  const list = query.Get({
    sql: {
      stmt: "SELECT a.*,b.picture FROM inventory a left join AllConsumablesDictionary b on a.dictionaryID=b.id where a.type='inStock'",
      args: [],
    },
  });

  //从list，分组,code相同的为同一种
  const goodsMap = list.reduce((acc, cur) => {
    if (acc.has(cur.code)) {
      acc.get(cur.code).number += 1;
    } else {
      acc.set(cur.code, { ...cur, number: 1 });
    }
    return acc;
  }, new Map());

  const valuesArray = Array.from(goodsMap.values()); // 转换Map的values为数组
  // console.log(valuesArray.length);
  const formattedItems = valuesArray
    .sort((a, b) => b.num - a.num) // 按数量降序排列
    // .slice(0, 4) // 取前四项
    .map((item) => {
      return {
        name: item.name,
        number: item.number,
        picture: item.picture || "",
        unit: item.unit || "",
      };
    });
  // console.log("全部商品:", formattedItems);

  return formattedItems; // 返回处理后的数组
}
function getNearExpiryAlert() {
  const query = new Query("default");
  const list = query.Get({
    sql: {
      stmt: "SELECT code FROM inventory WHERE type='inStock' and expiryStatus='nearExpiry'",
      args: [],
    },
  });
  const count = new Set(list.map((x) => x.code)).size;
  const data = {
    consumableTypeCount: count,
    totalNum: list.length,
  };
  return data;
}
function getTodayInbound(startDay, endDay) {
  // console.log("入库时间：", startDay, endDay);
  const query = new Query("default");
  const inboundList = query.Get({
    sql: {
      stmt: "SELECT * FROM inboundAndReturnDetail WHERE  created_at BETWEEN  ? AND ?",
      args: [startDay, endDay],
    },
  });
  return returnTodayInfo(inboundList);
}
function getTodayOutbound(startDay, endDay) {
  // console.log("出库时间：", startDay, endDay);
  const query = new Query("default");
  const outboundList = query.Get({
    sql: {
      stmt: "SELECT * FROM TakeAndReturnLogDetail WHERE type='take' and created_at BETWEEN ? AND?",
      args: [startDay, endDay],
    },
  });
  return returnTodayInfo(outboundList);
}
function returnTodayInfo(inboundList) {
  //从inboundList计算耗材的种数，code一样的为同一种
  const arrCodes = [
    ...new Set(
      inboundList
        .filter((x) => x.code) // 过滤空值
        .map((x) => x.code.toString())
    ),
  ]; // 转字符串

  const consumableTypeCount = arrCodes.length;
  //从inboundList计算总数量
  const totalNum = inboundList.length;
  //从inboundList计算总价格，价格从getGoodsPrice方法获取
  const goodsPrice = getGoodsPrice(arrCodes);
  //计算总价格，价格从getGoodsPrice方法获取
  const price = inboundList.reduce(
    (acc, cur) => acc + (goodsPrice.get(cur.code) || 0),
    0
  );

  return {
    consumableTypeCount,
    totalNum,
    price,
  };
}
function getYesterday() {
  const yesterday = new Date();
  const year = yesterday.getFullYear();
  const month = String(yesterday.getMonth() + 1).padStart(2, "0"); // 月份补零
  const day = String(yesterday.getDate()).padStart(2, "0"); // 日期补零

  return `${year}-${month}-${day}`;
}
function getGoodsPrice(arrCodes) {
  // console.log("arrCodes:", arrCodes);
  let subCodes = Array.from(arrCodes);

  let list = Process("models.hv3.dictionary.all.get", {
    select: ["subCode", "salePrice"],
    wheres: [{ column: "subCode", value: subCodes, op: "in" }],
  });
  const priceMap = list.reduce((acc, cur) => {
    acc.set(cur.subCode, cur.salePrice || 0);
    return acc;
  }, new Map());
  // 方法2：遍历打印每个键值对
  priceMap.forEach((value, key) => {
    // console.log(`耗材编码:${key} -> 价格:${value}`);
  });
  return priceMap; // 需要返回生成的Map
}