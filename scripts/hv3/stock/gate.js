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

const GATE_ALLOWED_TOP_KEYS = new Set(["deviceId", "records"]);
const GATE_ALLOWED_REC_KEYS = new Set([
  "eventId", "batchId", "rfid", "detectedTs",
  "name", "code", "spec", "manufacturer", "unit", "batch",
  "silentRecordOnly", "batchInStockCount", "cooldownSuppressedCount", "detailJson"
]);
const GATE_CTRL_RE = /[\x00-\x1F\x7F]/;
const GATE_RFID_RE = /^[!-~]{1,255}$/;
const GATE_MIN_TS = 946684800000;   // 2000-01-01T00:00:00Z
const GATE_MAX_TS = 4102444800000;  // 2100-01-01T00:00:00Z

function formatBeijingTime(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = n => (n < 10 ? "0" + n : String(n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function optionalText(value, maxLen, fieldName) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`${fieldName} 必须为字符串`);
  const s = value.trim();
  if (s.length > maxLen) throw new Error(`${fieldName} 长度超出限制(${maxLen})`);
  return s;
}

// 门禁免登录幂等上报接口：只写不读，按 eventId 去重，返回 acceptedIds 与 duplicateIds。
function uploadUnclaimedRecords(payload) {
  const bad = msg => ({ status: 400, message: msg, data: null });
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return bad("请求体必须为 JSON 对象");
  }
  const topKeys = Object.keys(payload);
  if (topKeys.length !== 2 || !topKeys.every(k => GATE_ALLOWED_TOP_KEYS.has(k))) {
    return bad("请求体仅允许 deviceId 与 records 字段");
  }
  if (typeof payload.deviceId !== "string") return bad("deviceId 必须为字符串");
  const deviceId = payload.deviceId.trim();
  if (!deviceId || deviceId.length > 128 || GATE_CTRL_RE.test(deviceId)) {
    return bad("deviceId 无效");
  }
  if (!Array.isArray(payload.records) || payload.records.length < 1 || payload.records.length > 200) {
    return bad("records 必须为 1 到 200 条数组");
  }

  const normalized = [];
  const seenBatchIds = new Set();
  const duplicateIds = [];
  const needLookupRfids = new Set();
  try {
    for (const raw of payload.records) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return bad("records 元素必须为对象");
      }
      for (const k of Object.keys(raw)) {
        if (!GATE_ALLOWED_REC_KEYS.has(k)) return bad(`存在不支持的字段: ${k}`);
      }
      if (typeof raw.eventId !== "string") return bad("eventId 必须为字符串");
      const eventId = raw.eventId.trim();
      if (!eventId || eventId.length > 64 || GATE_CTRL_RE.test(eventId)) return bad("eventId 无效");
      if (typeof raw.batchId !== "number" || !Number.isInteger(raw.batchId) || raw.batchId < 0) {
        return bad("batchId 必须为非负整数");
      }
      if (typeof raw.rfid !== "string" || !GATE_RFID_RE.test(raw.rfid)) {
        return bad("rfid 无效");
      }
      if (typeof raw.detectedTs !== "number" || !Number.isInteger(raw.detectedTs) ||
          raw.detectedTs < GATE_MIN_TS || raw.detectedTs > GATE_MAX_TS) {
        return bad("detectedTs 必须为有效毫秒时间戳");
      }
      const silentRecordOnly = raw.silentRecordOnly === undefined ? false : raw.silentRecordOnly;
      if (typeof silentRecordOnly !== "boolean") return bad("silentRecordOnly 必须为布尔值");
      const batchInStockCount = raw.batchInStockCount === undefined ? 1 : raw.batchInStockCount;
      if (typeof batchInStockCount !== "number" || !Number.isInteger(batchInStockCount) || batchInStockCount < 1) {
        return bad("batchInStockCount 必须为正整数");
      }
      const cooldownSuppressedCount = raw.cooldownSuppressedCount === undefined ? 0 : raw.cooldownSuppressedCount;
      if (typeof cooldownSuppressedCount !== "number" || !Number.isInteger(cooldownSuppressedCount) || cooldownSuppressedCount < 0) {
        return bad("cooldownSuppressedCount 必须为非负整数");
      }
      const name = optionalText(raw.name, 255, "name");
      const code = optionalText(raw.code, 255, "code");
      const spec = optionalText(raw.spec, 255, "spec");
      const manufacturer = optionalText(raw.manufacturer, 255, "manufacturer");
      const unit = optionalText(raw.unit, 64, "unit");
      const batch = optionalText(raw.batch, 255, "batch");
      const detailJson = optionalText(raw.detailJson, 16384, "detailJson");

      if (seenBatchIds.has(eventId)) {
        duplicateIds.push(eventId);
        continue;
      }
      seenBatchIds.add(eventId);
      if (!name || !code || !spec || !manufacturer || !unit) {
        needLookupRfids.add(raw.rfid);
      }
      normalized.push({
        eventId,
        batchId: raw.batchId,
        rfid: raw.rfid,
        name,
        code,
        spec,
        manufacturer,
        unit,
        batch,
        detectedTs: raw.detectedTs,
        detectedAt: formatBeijingTime(raw.detectedTs),
        silentRecordOnly: silentRecordOnly ? 1 : 0,
        batchInStockCount,
        cooldownSuppressedCount,
        detailJson
      });
    }
  } catch (err) {
    return bad(err.message);
  }

  try {
    // 批量补查缺失的基础耗材字段（查不到则保持空串，不阻塞事件入库）
    if (needLookupRfids.size > 0) {
      const invRows = Process("models.hv3.stock.inventory.Get", {
        select: ["rfid", "name", "spec", "code", "manufacturer", "unit", "batch", "dictionaryID"],
        wheres: [{ column: "rfid", op: "in", value: Array.from(needLookupRfids) }],
        limit: needLookupRfids.size
      });
      if (!Array.isArray(invRows)) throw new Error("inventory 查询返回异常");
      const invMap = new Map();
      const dictIds = new Set();
      const subCodes = new Set();
      for (const row of invRows) {
        invMap.set(row.rfid, row);
        if (!row.name || !row.spec || !row.manufacturer || !row.unit) {
          if (row.dictionaryID && Number(row.dictionaryID) > 0) dictIds.add(Number(row.dictionaryID));
          if (row.code) subCodes.add(String(row.code));
        }
      }
      const dictById = new Map();
      const dictByCode = new Map();
      if (dictIds.size > 0) {
        const dRows = Process("models.hv3.dictionary.all.Get", {
          select: ["id", "name", "specifiacation", "subCode", "manufacturer", "unit"],
          wheres: [{ column: "id", op: "in", value: Array.from(dictIds) }],
          limit: dictIds.size
        });
        if (!Array.isArray(dRows)) throw new Error("dictionary 查询返回异常");
        for (const d of dRows) dictById.set(Number(d.id), d);
      }
      if (subCodes.size > 0) {
        const cRows = Process("models.hv3.dictionary.all.Get", {
          select: ["id", "name", "specifiacation", "subCode", "manufacturer", "unit"],
          wheres: [{ column: "subCode", op: "in", value: Array.from(subCodes) }],
          limit: subCodes.size
        });
        if (!Array.isArray(cRows)) throw new Error("dictionary 查询返回异常");
        for (const d of cRows) dictByCode.set(String(d.subCode), d);
      }
      for (const item of normalized) {
        const inv = invMap.get(item.rfid);
        if (!inv) continue;
        const dict = (inv.dictionaryID && dictById.get(Number(inv.dictionaryID)))
          || (inv.code && dictByCode.get(String(inv.code)))
          || null;
        if (!item.name) item.name = String(inv.name || (dict && dict.name) || "");
        if (!item.code) item.code = String(inv.code || (dict && dict.subCode) || "");
        if (!item.spec) item.spec = String(inv.spec || (dict && dict.specifiacation) || "");
        if (!item.manufacturer) item.manufacturer = String(inv.manufacturer || (dict && dict.manufacturer) || "");
        if (!item.unit) item.unit = String(inv.unit || (dict && dict.unit) || "");
        if (!item.batch) item.batch = String(inv.batch || "");
      }
    }

    const query = new Query("default");
    const ids = normalized.map(r => r.eventId);
    const placeholders = ids.map(() => "?").join(",");
    const existingRows = query.Get({
      sql: {
        stmt: `SELECT event_id FROM gate_unclaimed_record WHERE event_id IN (${placeholders})`,
        args: ids
      }
    });
    if (!Array.isArray(existingRows)) throw new Error("查询已有事件失败");
    const existingSet = new Set(existingRows.map(r => String(r.event_id)));
    const createdAt = formatBeijingTime(Date.now());
    const acceptedIds = [];
    const insertStmt = `INSERT OR IGNORE INTO gate_unclaimed_record
      (event_id, device_id, batch_id, rfid, name, code, spec, manufacturer, unit, batch,
       detected_at, detected_ts, silent_record_only, batch_in_stock_count, cooldown_suppressed_count,
       detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    for (const item of normalized) {
      if (existingSet.has(item.eventId)) {
        duplicateIds.push(item.eventId);
        continue;
      }
      query.Run({
        sql: {
          stmt: insertStmt,
          args: [
            item.eventId, deviceId, item.batchId, item.rfid, item.name, item.code, item.spec,
            item.manufacturer, item.unit, item.batch, item.detectedAt, item.detectedTs,
            item.silentRecordOnly, item.batchInStockCount, item.cooldownSuppressedCount,
            item.detailJson, createdAt
          ]
        }
      });
      acceptedIds.push(item.eventId);
    }

    return {
      status: 200,
      message: "上报通道门未取用记录成功",
      data: { acceptedIds, duplicateIds }
    };
  } catch (e) {
    if (typeof log !== "undefined" && log.Error) {
      log.Error("上报通道门未取用记录失败: %v", e.message || e);
    }
    return { status: 503, message: "保存通道门未取用记录失败", data: null };
  }
}
