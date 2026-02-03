/**
 * SPD 测试/演示数据工具
 *
 * 【警告】仅供命令行调试和本地演示使用，不挂 HTTP 接口
 *
 * 使用方式:
 *   yao run scripts.hv3.tools.spd_test_data.mockData
 *   yao run scripts.hv3.tools.spd_test_data.test_getPendingInboundOrder
 */

/**
 * 模拟入库数据 - 用于本地演示和联调
 * @returns {Array} 模拟的入库数据列表
 */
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

/**
 * 测试 getPendingInboundOrder 接口
 * @returns {Array} 查询结果
 */
function test_getPendingInboundOrder() {
  const result = Process("scripts.hv3.connect_db.db.getPendingInboundOrder", "2025-10-21 00:00:00");
  return result;
}
