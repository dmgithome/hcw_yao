// 门禁服务在操作员退出后仍要工作。此入口只接收精确标签，不复用含人员和库位详情的扫描结果。
function lookup(payload) {
  const invalid = { status: 400, message: "请提供 1 到 500 个有效 RFID", data: null };
  const unavailable = { status: 503, message: "读取库存状态失败", data: null };
  if (!payload || Object.keys(payload).length !== 1 || !Array.isArray(payload.dataList) ||
      payload.dataList.length < 1 || payload.dataList.length > 500) return invalid;
  const tags = new Set();
  for (const tag of payload.dataList) {
    if (typeof tag !== "string" || !/^[!-~]{1,255}$/.test(tag)) return invalid;
    tags.add(tag);
  }

  try {
    const rows = Process("models.hv3.stock.inventory.Get", {
      select: ["rfid", "status"],
      wheres: [{ column: "rfid", op: "in", value: Array.from(tags) }],
      limit: tags.size
    });
    if (!Array.isArray(rows)) return unavailable;
    const byTag = new Map();
    for (const row of rows) {
      if (!tags.has(row.rfid) || byTag.has(row.rfid)) return unavailable;
      byTag.set(row.rfid, row.status);
    }
    const groups = { inStockList: [], takenList: [], consumedList: [], usedReturnList: [], notInStockList: [] };
    for (const rfid of tags) {
      if (!byTag.has(rfid)) {
        groups.notInStockList.push(rfid);
        continue;
      }
      const status = byTag.get(rfid);
      if (!["inStock", "taken", "consumed", "usedReturn"].includes(status)) return unavailable;
      groups[status + "List"].push({ rfid });
    }
    return { status: 200, message: "查询库存状态成功", data: groups };
  } catch (e) {
    return unavailable;
  }
}
