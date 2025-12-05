// 连接spd 数据库相关操作

// 从视图中获取待上架耗材信息
function getPendingInboundOrder(beginDate) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector
    const _data = query.Get({
      sql: {
        // 返回事件时间，统一下游处理
        stmt: "SELECT CODE AS code,NAME AS name,rfid,BATCH AS batch,EXPIRY_DATE AS  expiryDate, PRODUCTION_DATE AS productionDate, ORDER_CODE AS orderNo, NUM AS quantity,UNIT AS unit,SPEC AS  spec, CREATE_DATE as eventTime FROM spd_view_in_order_forhcw WHERE CREATE_DATE > ?",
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
  } catch (e) {
    console.log("e:", e.message);
  }
}

// mock数据
function mockData() {
  return [
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 1,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250001",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 2,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250002",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 3,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250003",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 4,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250004",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 5,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250005",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 6,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250006",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 7,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250007",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 8,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250008",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 9,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250009",
      spec: "TEST-2",
      unit: "个",
    },
    {
      batch: "2024052102",
      brand: "高值耗材演示商品",
      expiryDate: "2031-05-04T00:00:00Z",
      id: 10,
      manufacturer: "天津华燕康源科技有限公司",
      name: "高值耗材演示商品",
      orderNo: "RK2024052100001",
      productionDate: "2024-05-02T00:00:00Z",
      quantity: "1.000",
      rfid: "202405212327250010",
      spec: "TEST-2",
      unit: "个",
    },
  ];
}

// 测试：getPendingInboundOrder
function test_getPendingInboundOrder() {
  const result = getPendingInboundOrder("2025-10-21 00:00:00"); // 替换为实际的开始日期
  return result;
}
