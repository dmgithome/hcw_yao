// 连接spd 数据库相关操作

// 从视图中获取待上架耗材信息
function getPendingInboundOrder(beginDate) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector
    const _data = query.Get({
      sql: {
        // 返回事件时间，统一下游处理
        stmt: "SELECT CODE AS code,NAME AS name,rfid,BATCH AS batch,EXPIRY_DATE AS  expiryDate, PRODUCTION_DATE AS productionDate, ORDER_CODE AS orderNo, NUM AS quantity,UNIT AS unit,SPEC AS  spec, CREATE_DATE as eventTime, RP_NAME_TO AS rpNameTo, RP_CODE_TO AS rpCodeTo FROM spd_view_in_order_forhcw WHERE CREATE_DATE > ?",
        args: [beginDate],
      },
    });

    return _data;
  } catch (e) {
    console.log("e:", e.message);
    log.Error("%v", "连接spd 数据库相关操作:" + e);
    throw {
      message: "连接spd 数据库视图失败:" + e,
      code: 500,
    };
  }
}
// 获取退库单(按实际情况修改查询条件)
function getPendingReturnOrder(startDate) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector
    const _data = query.Get({
      sql: {
        // 聚合RFID，并取该订单的最大事件时间
        stmt: "SELECT ORDER_CODE as orderNo, JSON_ARRAYAGG(rfid) as rfids, MAX(CREATE_DATE) as eventTime FROM spd_view_return_stock_order_forhcw WHERE CREATE_DATE > ? GROUP BY orderNo",
        args: [startDate],
      },
    });

    return _data;
  } catch (e) {
    console.log("e:", e.message);
    log.Error("%v", "连接spd 数据库相关操作(退库单):" + e);
    throw {
      message: "连接spd 数据库视图(退库单)失败:" + e,
      code: 500,
    };
  }
}
// 获取耗材使用日志
function getConsumableLog(lastTime) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector

    const data = query.Get({
      sql: {
        // 补充事件时间，保持小写字段名，避免后续大小写不一致
        stmt: "SELECT CODE as code, RFID as rfid, TYPE as type, CREATE_TIME as eventTime FROM spd_view_expend_forhcw WHERE CREATE_TIME > ?",
        args: [lastTime],
      },
    });

    return data;
  } catch (e) { throw new Error("SPD 消耗查询失败"); }
}


// 【已迁移】mockData 和 test_getPendingInboundOrder 已迁移到 scripts/hv3/tools/spd_test_data.js
// 调用方式: yao run scripts.hv3.tools.spd_test_data.mockData

// Keep quantities and order membership. The original grouped API remains available to clients.
function getPendingReturnLines(startDate) {
  return new Query("spd_view").Get({sql:{
    stmt:"SELECT ORDER_CODE AS orderNo,RFID AS rfid,CODE AS code,BATCH AS batch,NUM AS quantity,UNIT AS unit,"+
      "CREATE_DATE AS eventTime FROM spd_view_return_stock_order_forhcw WHERE CREATE_DATE > ? ORDER BY ORDER_CODE,CREATE_DATE,RFID",
    args:[startDate]}});
}
