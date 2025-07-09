// 连接spd 数据库相关操作

// 从视图中获取待上架耗材信息
function getPendingInboundOrder(beginDate) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector
    const _data = query.Get({
      sql: {
        stmt: "SELECT * FROM view_pendinginboundorder WHERE createTime > ?",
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
  var query = new Query("spd_view"); //可以指定不同的数据库connector
  const _data = query.Get({
    sql: {
      stmt: "SELECT * FROM view_returnorder WHERE createTime > ?",
      args: [startDate],
    },
  });
 
  return _data;
}
// 获取耗材使用日志
function getConsumableLog(lastTime) {
  try {
    var query = new Query("spd_view"); //可以指定不同的数据库connector

    const data = query.Get({
      sql: {
        stmt: "SELECT * FROM spd_view_expend WHERE CREAT_TIME > ?",
        args: [lastTime],
      },
    });

    return data;
  } catch (e) {
    console.log("e:", e.message);
  }
}

function test1() {
  let _data = getConsumableLog();
}
function test() {
  let _data = getPendingInboundOrder({ id: 1, rfid: "202405212327250009" });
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
