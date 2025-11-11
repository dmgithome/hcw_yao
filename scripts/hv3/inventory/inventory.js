/**
 * @description 统计当前库存数量
 * @returns Map<code,quantity> 返回库存统计结果，包含耗材编码和对应库存数量
 */
function getStockQuantity() {
  try {
    const query = new Query("default");
    const result = query.Get({
      sql: {
        stmt: "SELECT code, SUM(number) AS quantity  FROM inventory where status='inStock' GROUP  BY code",
      },
    });
    const stockMap = result.reduce((map, item) => {
      map[item.code] = item.quantity;
      return map;
    }, {});
    return Process("scripts.return.Success", stockMap, "库存统计成功");
  } catch (e) {
    log.Error("库存统计失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
