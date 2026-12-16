// 门禁服务在操作员退出后仍要工作。此入口只接收精确标签，返回状态及非敏感耗材展示信息（不含人员、价格和库位）。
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
      select: ["rfid", "status", "name", "spec", "code", "manufacturer", "unit", "batch", "dictionaryID"],
      wheres: [{ column: "rfid", op: "in", value: Array.from(tags) }],
      limit: tags.size
    });
    if (!Array.isArray(rows)) return unavailable;
    const byTag = new Map();
    const dictIds = new Set();
    const subCodes = new Set();
    for (const row of rows) {
      if (!tags.has(row.rfid) || byTag.has(row.rfid)) return unavailable;
      byTag.set(row.rfid, row);
      const missingInfo = !row.name || !row.spec || !row.manufacturer || !row.unit;
      if (missingInfo) {
        if (row.dictionaryID && Number(row.dictionaryID) > 0) dictIds.add(Number(row.dictionaryID));
        if (row.code) subCodes.add(String(row.code));
      }
    }

    // 仅在库存行缺失名称/规格/厂家/单位时兜底查耗材字典；查不到或失败不影响主流程
    const dictById = new Map();
    const dictByCode = new Map();
    if (dictIds.size > 0 || subCodes.size > 0) {
      try {
        if (dictIds.size > 0) {
          const dRows = Process("models.hv3.dictionary.all.Get", {
            select: ["id", "name", "specifiacation", "subCode", "manufacturer", "unit"],
            wheres: [{ column: "id", op: "in", value: Array.from(dictIds) }],
            limit: dictIds.size
          }) || [];
          for (const d of dRows) {
            if (d && d.id != null) dictById.set(Number(d.id), d);
          }
        }
        if (subCodes.size > 0) {
          const cRows = Process("models.hv3.dictionary.all.Get", {
            select: ["id", "name", "specifiacation", "subCode", "manufacturer", "unit"],
            wheres: [{ column: "subCode", op: "in", value: Array.from(subCodes) }],
            limit: subCodes.size
          }) || [];
          for (const d of cRows) {
            if (d && d.subCode) dictByCode.set(String(d.subCode), d);
          }
        }
      } catch (ignore) {}
    }

    const groups = { inStockList: [], takenList: [], consumedList: [], usedReturnList: [], notInStockList: [] };
    for (const rfid of tags) {
      if (!byTag.has(rfid)) {
        groups.notInStockList.push(rfid);
        continue;
      }
      const row = byTag.get(rfid);
      const status = row.status;
      if (!["inStock", "taken", "consumed", "usedReturn"].includes(status)) return unavailable;
      const dict = (row.dictionaryID && dictById.get(Number(row.dictionaryID)))
        || (row.code && dictByCode.get(String(row.code)))
        || null;
      const item = { rfid };
      const name = row.name || (dict && dict.name) || "";
      const spec = row.spec || (dict && dict.specifiacation) || "";
      const code = row.code || (dict && dict.subCode) || "";
      const manufacturer = row.manufacturer || (dict && dict.manufacturer) || "";
      const unit = row.unit || (dict && dict.unit) || "";
      const batch = row.batch || "";
      if (name) item.name = String(name);
      if (spec) item.spec = String(spec);
      if (code) item.code = String(code);
      if (manufacturer) item.manufacturer = String(manufacturer);
      if (unit) item.unit = String(unit);
      if (batch) item.batch = String(batch);
      groups[status + "List"].push(item);
    }
    return { status: 200, message: "查询库存状态成功", data: groups };
  } catch (e) {
    return unavailable;
  }
}
