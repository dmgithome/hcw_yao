// 通道门未取用记录查询与处理（需 bearer-jwt 鉴权）

const GATE_HANDLING_METHODS = new Set([
  "processed",
  "negotiateReturn",
  "thisTimeAllowed",
  "ignored",
]);

function formatGateNowBeijing() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const pad = (n) => (n < 10 ? "0" + n : String(n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function mapGateRecordRow(row) {
  return {
    id: Number(row.id),
    eventId: String(row.event_id),
    deviceId: String(row.device_id),
    batchId: Number(row.batch_id),
    rfid: String(row.rfid),
    name: row.name || "",
    code: row.code || "",
    spec: row.spec || "",
    manufacturer: row.manufacturer || "",
    unit: row.unit || "",
    batch: row.batch || "",
    detectedAt: String(row.detected_at),
    detectedTs: Number(row.detected_ts),
    silentRecordOnly: Number(row.silent_record_only) === 1,
    batchInStockCount: Number(row.batch_in_stock_count),
    cooldownSuppressedCount: Number(row.cooldown_suppressed_count),
    detailJson: row.detail_json || "",
    handlingMethod: row.handling_method || null,
    handlerId: row.handler_id == null ? null : Number(row.handler_id),
    handlerName: row.handler_name || null,
    handleRemark: row.handle_remark || null,
    handledAt: row.handled_at || null,
    createdAt: String(row.created_at),
  };
}

function getGateUnclaimedRecords(params) {
  try {
    if (!params || typeof params !== "object") {
      return Process("scripts.return.Error", null, 400, "请求参数无效");
    }
    const page = Number(params.page);
    const pagesize = Number(params.pagesize);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pagesize) || pagesize < 1 || pagesize > 50000) {
      return Process("scripts.return.Error", null, 400, "分页参数无效");
    }

    const conds = [];
    const args = [];

    if (params.handleStatus !== undefined && params.handleStatus !== null && params.handleStatus !== "") {
      if (params.handleStatus === "pending") {
        conds.push("handling_method IS NULL");
      } else if (params.handleStatus === "handled") {
        conds.push("handling_method IS NOT NULL");
      } else {
        return Process("scripts.return.Error", null, 400, "handleStatus 仅支持 pending 或 handled");
      }
    }
    if (params.handlingMethod !== undefined && params.handlingMethod !== null && params.handlingMethod !== "") {
      if (!GATE_HANDLING_METHODS.has(params.handlingMethod)) {
        return Process("scripts.return.Error", null, 400, "handlingMethod 参数无效");
      }
      conds.push("handling_method = ?");
      args.push(params.handlingMethod);
    }
    if (typeof params.rfid === "string" && params.rfid.trim()) {
      conds.push("rfid LIKE ?");
      args.push(`%${params.rfid.trim()}%`);
    }
    if (typeof params.consumable === "string" && params.consumable.trim()) {
      const kw = `%${params.consumable.trim()}%`;
      conds.push("(name LIKE ? OR code LIKE ? OR spec LIKE ?)");
      args.push(kw, kw, kw);
    }
    if (typeof params.deviceId === "string" && params.deviceId.trim()) {
      conds.push("device_id LIKE ?");
      args.push(`%${params.deviceId.trim()}%`);
    }
    if (params.batchId !== undefined && params.batchId !== null && params.batchId !== "") {
      const batchId = Number(params.batchId);
      if (!Number.isInteger(batchId) || batchId < 0) {
        return Process("scripts.return.Error", null, 400, "batchId 参数无效");
      }
      conds.push("batch_id = ?");
      args.push(batchId);
    }
    if (typeof params.silentRecordOnly === "boolean") {
      conds.push("silent_record_only = ?");
      args.push(params.silentRecordOnly ? 1 : 0);
    }
    if (Array.isArray(params.date) && params.date.length === 2) {
      const startRaw = typeof params.date[0] === "string" ? params.date[0].trim() : "";
      const endRaw = typeof params.date[1] === "string" ? params.date[1].trim() : "";
      if (startRaw) {
        const start = startRaw.length === 10 ? `${startRaw} 00:00:00` : startRaw;
        conds.push("detected_at >= ?");
        args.push(start);
      }
      if (endRaw) {
        const end = endRaw.length === 10 ? `${endRaw} 23:59:59` : endRaw;
        conds.push("detected_at <= ?");
        args.push(end);
      }
    }

    const whereSql = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const query = new Query("default");
    const countRows = query.Get({
      sql: {
        stmt: `SELECT COUNT(*) AS total FROM gate_unclaimed_record ${whereSql}`,
        args,
      },
    });
    if (!Array.isArray(countRows) || countRows.length !== 1) {
      throw new Error("统计通道门未取用记录总数失败");
    }
    const total = Number(countRows[0].total);

    const offset = (page - 1) * pagesize;
    const rows = query.Get({
      sql: {
        stmt: `SELECT id, event_id, device_id, batch_id, rfid, name, code, spec, manufacturer, unit, batch,
                      detected_at, detected_ts, silent_record_only, batch_in_stock_count, cooldown_suppressed_count,
                      detail_json, handling_method, handler_id, handler_name, handle_remark, handled_at, created_at
                 FROM gate_unclaimed_record
                 ${whereSql}
                ORDER BY detected_ts DESC, id DESC
                LIMIT ? OFFSET ?`,
        args: [...args, pagesize, offset],
      },
    });
    if (!Array.isArray(rows)) {
      throw new Error("查询通道门未取用记录列表失败");
    }

    return Process(
      "scripts.return.Success",
      {
        page,
        pagesize,
        total,
        items: rows.map(mapGateRecordRow),
      },
      "查询通道门未取用记录成功"
    );
  } catch (e) {
    if (typeof log !== "undefined" && log.Error) {
      log.Error("查询通道门未取用记录失败: %v", e.stack || e.message || e);
    }
    return Process("scripts.return.Error", null, 500, `查询失败: ${e.message}`);
  }
}

function handleGateUnclaimed(params) {
  try {
    if (!params || typeof params !== "object") {
      return Process("scripts.return.Error", null, 400, "请求参数无效");
    }
    if (!Array.isArray(params.ids) || params.ids.length < 1 || params.ids.length > 200) {
      return Process("scripts.return.Error", null, 400, "ids 必须为 1 到 200 个记录ID");
    }
    const ids = [];
    const seen = new Set();
    for (const rawId of params.ids) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || id <= 0) {
        return Process("scripts.return.Error", null, 400, "ids 中存在无效记录ID");
      }
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (typeof params.handlingMethod !== "string" || !GATE_HANDLING_METHODS.has(params.handlingMethod)) {
      return Process("scripts.return.Error", null, 400, "处理方式无效");
    }
    let handleRemark = "";
    if (params.handleRemark !== undefined && params.handleRemark !== null) {
      if (typeof params.handleRemark !== "string") {
        return Process("scripts.return.Error", null, 400, "处理备注必须为字符串");
      }
      handleRemark = params.handleRemark.trim();
      if (handleRemark.length > 500) {
        return Process("scripts.return.Error", null, 400, "处理备注长度不能超过 500 字");
      }
    }

    const userId = Number(Process("session.get", "user_id"));
    if (!Number.isInteger(userId) || userId <= 0) {
      return Process("scripts.return.Error", null, 401, "未登录或会话已失效");
    }
    const query = new Query("default");
    const users = query.Get({
      sql: {
        stmt: "SELECT id, name, status FROM admin_user WHERE id = ? AND deleted_at IS NULL",
        args: [userId],
      },
    });
    if (!Array.isArray(users) || users.length !== 1 || users[0].status !== "enabled") {
      return Process("scripts.return.Error", null, 403, "当前用户不可用");
    }
    const handlerName = String(users[0].name || "");

    const placeholders = ids.map(() => "?").join(",");
    const targets = query.Get({
      sql: {
        stmt: `SELECT id, handling_method FROM gate_unclaimed_record WHERE id IN (${placeholders})`,
        args: ids,
      },
    });
    if (!Array.isArray(targets) || targets.length !== ids.length) {
      return Process("scripts.return.Error", null, 404, "存在不存在的记录，请刷新后重试");
    }
    if (targets.some((r) => r.handling_method !== null && r.handling_method !== "")) {
      return Process("scripts.return.Error", null, 409, "存在已处理的记录，请刷新后重试");
    }

    const handledAt = formatGateNowBeijing();
    query.Run({
      sql: {
        stmt: `UPDATE gate_unclaimed_record
                  SET handling_method = ?, handler_id = ?, handler_name = ?, handle_remark = ?, handled_at = ?
                WHERE id IN (${placeholders}) AND handling_method IS NULL`,
        args: [params.handlingMethod, userId, handlerName, handleRemark, handledAt, ...ids],
      },
    });

    return Process(
      "scripts.return.Success",
      { updated: ids.length, handlerId: userId, handlerName, handledAt },
      "处理成功"
    );
  } catch (e) {
    if (typeof log !== "undefined" && log.Error) {
      log.Error("处理通道门未取用记录失败: %v", e.stack || e.message || e);
    }
    return Process("scripts.return.Error", null, 500, `处理失败: ${e.message}`);
  }
}
