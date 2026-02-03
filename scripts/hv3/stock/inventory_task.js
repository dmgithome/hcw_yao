// 库存盘点任务相关脚本
// 对应 API: apis/hv3/inventory_task.http.yao -> scripts.hv3.stock.inventory_task.*

/**
 * 生成盘点任务号：前缀 PD + YYYYMMDDHHmmss
 */
function generateTaskId() {
  const now = new Date();
  const pad = (n) => (n < 10 ? "0" + n : "" + n);
  const pad3 = (n) => String(n).padStart(3, "0");
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const HH = pad(now.getHours());
  const MM = pad(now.getMinutes());
  const SS = pad(now.getSeconds());
  const MS = pad3(now.getMilliseconds());
  const RND = pad3(Math.floor(Math.random() * 1000));
  return `PD${yyyy}${mm}${dd}${HH}${MM}${SS}${MS}${RND}`;
}

/**
 * 统计盘点明细行数量。
 * 说明：当前 Yao 版本未提供 models.count Handler，这里统一用 Get + rows.length 实现，
 * 避免每处自己拼 Count 调用导致兼容性问题。
 */
function countInventoryTaskDetails(wheres) {
  try {
    const rows =
      Process("models.hv3.stock.inventory_task_detail.Get", {
        select: ["id"],
        wheres: wheres || [],
        // 单任务明细量有限，这里用较大上限兜底
        limit: 1000000,
      }) || [];
    return rows.length;
  } catch (e) {
    log.Error("%v", "countInventoryTaskDetails 统计失败:" + e.message);
    return 0;
  }
}

/**
 * SQLite `too many SQL variables` 兼容处理
 * - SQLite 在不同编译参数下变量上限不同（常见 999 / 32766）
 * - 这里采取保守策略：对 `IN (...)` 与批量 Insert 按安全阈值分批执行
 */
let __cachedDbDriver = null;
function getDbDriver() {
  if (__cachedDbDriver !== null) return __cachedDbDriver;
  try {
    __cachedDbDriver = String(Process("utils.env.Get", "YAO_DB_DRIVER") || "");
  } catch (e) {
    __cachedDbDriver = "";
  }
  return __cachedDbDriver;
}

function isSqliteDriver() {
  return /sqlite/i.test(getDbDriver());
}

function splitToChunks(list, chunkSize) {
  const size = Math.max(1, Number(chunkSize) || 1);
  const arr = Array.isArray(list) ? list : [];
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function getSafeSqlVarLimit() {
  // 留出余量，避免不同 handler 额外占位符导致临界失败
  return isSqliteDriver() ? 900 : 50000;
}

function getSafeInBatchSize() {
  // `IN (...)` 单次批量大小（SQLite 用保守阈值）
  return getSafeSqlVarLimit();
}

function getSafeInsertBatchSize(columnCount) {
  // 单次 insert 的行数上限 = floor(变量上限 / 列数)
  if (!isSqliteDriver()) return 1000;
  const cols = Math.max(1, Number(columnCount) || 1);
  return Math.max(1, Math.floor(getSafeSqlVarLimit() / cols));
}

function batchInsert(processName, columns, values) {
  const cols = Array.isArray(columns) ? columns : [];
  const rows = Array.isArray(values) ? values : [];
  if (cols.length === 0 || rows.length === 0) return;

  const batchSize = getSafeInsertBatchSize(cols.length);
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    Process(processName, cols, chunk);
  }
}

function buildOperatingRoomNames(roomIds, roomNameMap, maxLength) {
  const ids = Array.isArray(roomIds) ? roomIds : [];
  const map = roomNameMap instanceof Map ? roomNameMap : new Map();
  const maxLen = Math.max(0, Number(maxLength) || 0);
  if (ids.length === 0) return "";

  const names = ids
    .map((id) => map.get(String(id)) || "")
    .filter((n) => !!n);
  if (names.length === 0) return "";

  const joined = names.join(",");
  if (maxLen === 0 || joined.length <= maxLen) {
    return joined;
  }

  const suffix = `...(共${names.length}个地点)`;
  const keepMax = Math.max(0, maxLen - suffix.length);
  if (keepMax === 0) {
    return suffix.substring(0, maxLen);
  }

  let kept = "";
  for (let i = 0; i < names.length; i++) {
    const next = kept ? kept + "," + names[i] : names[i];
    if (next.length > keepMax) break;
    kept = next;
  }

  if (!kept) {
    kept = String(names[0]).substring(0, keepMax);
  }

  return kept + suffix;
}

/**
 * 创建盘点任务并生成明细快照
 * payload: {
 *   taskName: string,
 *   operatingRoomIDs: number[],
 *   remark?: string,
 *   userID?: number
 * }
 */
function createTask(payload) {
  let taskId = null;
  let now = null;
  try {
    const {
      taskName,
      operatingRoomIDs,
      remark,
      userID,
      inventoryStatusList,
    } = payload || {};

    // 检查是否存在未完成的任务（draft/running/review 状态）
    // 注：使用 op:"in" 替代 notin，因为 notin 对数组支持可能有问题
    const unfinishedTasks = Process("models.hv3.stock.inventory_task.Get", {
      wheres: [
        { column: "status", value: ["draft", "running", "review"], op: "in" }
      ],
      limit: 1
    }) || [];
    if (unfinishedTasks.length > 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        `已存在未完成的盘点任务（${unfinishedTasks[0].taskId}），请先完成或作废后再新建`
      );
    }

    // taskName 可选，不再强制要求
    if (!Array.isArray(operatingRoomIDs) || operatingRoomIDs.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "operatingRoomIDs 不能为空"
      );
    }

    // 规范化地点 ID（使用统一地点模型 locations.id，按字符串存储）
    const roomIds = Array.from(
      new Set(
        (operatingRoomIDs || [])
          .map((id) => String(id))
          .filter((id) => id !== "")
      )
    );
    if (roomIds.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "operatingRoomIDs 非法"
      );
    }

    // 获取地点名称（统一地点模型 locations）
    const rooms = [];
    const roomIdChunks = splitToChunks(roomIds, getSafeInBatchSize());
    roomIdChunks.forEach((chunk) => {
      const part =
        Process("models.hv3.stock.locations.Get", {
          select: ["id", "name"],
          wheres: [{ column: "id", value: chunk, op: "in" }],
          limit: chunk.length,
        }) || [];
      part.forEach((r) => rooms.push(r));
    });
    if (!rooms || rooms.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "未找到对应的地点信息"
      );
    }
    const roomNameMap = new Map(rooms.map((r) => [String(r.id), r.name || ""]));
    // operatingRoomNames 字段长度为 1000，支持全选地点时需做摘要避免溢出
    const operatingRoomNames = buildOperatingRoomNames(roomIds, roomNameMap, 1000);

    // 获取创建人信息（可选）
    let createdById = null;
    let createdByName = "";
    if (userID) {
      try {
        const u =
          Process("models.admin.user.Get", {
            wheres: [{ column: "id", value: userID }],
            limit: 1,
          })[0] || null;
        if (u) {
          createdById = u.id;
          createdByName = u.name || "";
        }
      } catch (e) {
        // 获取用户失败不影响主流程，仅记录日志
        log.Error("%v", "获取创建人信息失败:" + e.message);
      }
    }

    // 组装库存状态过滤条件：允许调用方指定，未指定则默认使用 inStock/taken/usedReturn
    const allowedStatuses = ["inStock", "taken", "consumed", "usedReturn"];
    let statusList = Array.isArray(inventoryStatusList)
      ? inventoryStatusList.filter((s) => allowedStatuses.includes(String(s)))
      : [];
    if (statusList.length === 0) {
      // 默认盘点 inStock / taken / usedReturn
      statusList = ["inStock", "taken", "usedReturn"];
    }

    {

    // 创建任务头
    taskId = generateTaskId();
    now = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    Process("models.hv3.stock.inventory_task.Create", {
      taskId,
      taskName: taskName ? String(taskName).trim() : "",
      status: "draft",
      operatingRoomIDs: roomIds,
      operatingRoomNames,
      plannedCount: 0,
      scannedCount: 0,
      normalCount: 0,
      missingCount: 0,
      surplusCount: 0,
      createdById,
      createdByName,
      startTime: null,
      endTime: null,
      remark: remark || "",
      created_at: now,
      updated_at: now,
    });

    // 写入明细快照：
    // - 支持“全选所有地点”
    // - 通过“地点分片 + 游标分页 + 分批 Insert”避免 SQLite 变量上限/内存爆炸
    const detailColumns = [
      "taskId",
      "rfid",
      "code",
      "name",
      "spec",
      "brand",
      "manufacturer",
      "batch",
      "expiryDate",
      "unit",
      "price",
      "operatingRoomID",
      "operatingRoomName",
      "participateInventory",
      "snapshotStatus",
      "scanStatus",
      "checkStatus",
      "firstScannedAt",
      "lastScannedAt",
      "lastScanOperatingRoomID",
      "diffMark",
      "diffRemark",
      "created_at",
      "updated_at",
    ];

    const INVENTORY_PAGE_SIZE = 10000;
    const locationChunkSize = Math.max(1, getSafeInBatchSize() - 50);
    const locationChunks = splitToChunks(roomIds, locationChunkSize);

    let plannedCount = 0;
    const dictCache = {};
    let disableDictFilter = false;

    for (let locIdx = 0; locIdx < locationChunks.length; locIdx++) {
      const locChunk = locationChunks[locIdx];
      let lastId = 0;
      let pageNo = 0;

      while (true) {
        const batch =
          Process("models.hv3.stock.inventory.Get", {
            wheres: [
              { column: "current_location_id", value: locChunk, op: "in" },
              { column: "status", value: statusList, op: "in" },
              { column: "id", value: lastId, op: "gt" }
            ],
            orders: [{ column: "id", option: "asc" }],
            limit: INVENTORY_PAGE_SIZE,
          }) || [];

        if (batch.length === 0) break;

        lastId = batch[batch.length - 1].id;
        pageNo++;

        // 依据字典子码 participateInventory 过滤参与盘点的库存（失败则退化为全部参与）
        if (!disableDictFilter) {
          try {
            const needLoad = [];
            const seen = {};
            batch.forEach((it) => {
              const c = it && it.code;
              if (!c) return;
              const code = String(c);
              if (seen[code]) return;
              seen[code] = true;
              if (dictCache.hasOwnProperty(code)) return;
              needLoad.push(code);
            });

            if (needLoad.length > 0) {
              const codeChunks = splitToChunks(needLoad, getSafeInBatchSize());
              codeChunks.forEach((chunk) => {
                const dicts =
                  Process("models.hv3.dictionary.all.Get", {
                    select: ["subCode", "participateInventory"],
                    wheres: [{ column: "subCode", value: chunk, op: "in" }],
                    limit: chunk.length,
                  }) || [];
                dicts.forEach((d) => {
                  if (!d || !d.subCode) return;
                  // 未显式为 false 时默认参与盘点
                  dictCache[String(d.subCode)] =
                    d.participateInventory === false ? false : true;
                });
              });
            }
          } catch (e) {
            disableDictFilter = true;
            log.Error("%v", "按 participateInventory 过滤失败(退化为全量参与):" + e.message);
          }
        }

        const values = [];
        batch.forEach((item) => {
          if (!item) return;

          const code = item.code ? String(item.code) : "";
          if (!disableDictFilter && code) {
            if (dictCache.hasOwnProperty(code) && dictCache[code] === false) {
              return;
            }
          }

          const roomId =
            item.current_location_id != null
              ? String(item.current_location_id)
              : null;
          const roomName =
            (roomId && roomNameMap.get(String(roomId))) ||
            item.operatingRoomName ||
            "";

          values.push([
            taskId,
            item.rfid || "",
            code,
            item.name || "",
            item.spec || "",
            item.brand || "",
            item.manufacturer || "",
            item.batch || "",
            item.expiryDate || "",
            item.unit || "",
            item.price || "",
            roomId,
            roomName,
            true,
            item.status || "inStock",
            "notScanned",
            null,
            null,
            null,
            null,
            "none",
            "",
            now,
            now,
          ]);
        });

        if (values.length > 0) {
          batchInsert(
            "models.hv3.stock.inventory_task_detail.Insert",
            detailColumns,
            values
          );
          plannedCount += values.length;
        }

        console.log(
          `盘点明细生成：地点块 ${locIdx + 1}/${locationChunks.length}，第 ${pageNo} 批，本批 ${batch.length} 条，累计生成 ${plannedCount} 条`
        );

        if (batch.length < INVENTORY_PAGE_SIZE) break;
      }
    }

    // 回写 plannedCount（创建时需先落头表）
    Process(
      "models.hv3.stock.inventory_task.UpdateWhere",
      { wheres: [{ column: "taskId", value: taskId }] },
      { plannedCount, updated_at: now }
    );

    return Process(
      "scripts.return.Success",
      {
        taskId,
        taskName,
        operatingRoomIDs: roomIds,
        operatingRoomNames,
        plannedCount,
      },
      "创建盘点任务成功"
    );
    }
  } catch (e) {
    log.Error("%v", "创建盘点任务失败:" + e.message);
    // 避免创建头表后明细失败导致“永远有未完成任务”
    if (taskId) {
      try {
        const safeNow =
          now || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
        Process(
          "models.hv3.stock.inventory_task.UpdateWhere",
          { wheres: [{ column: "taskId", value: taskId }] },
          { status: "canceled", updated_at: safeNow }
        );
      } catch (_e) {
        // ignore
      }
    }
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 任务状态流转基础方法
 */
function changeStatus(taskId, fromStatusList, toStatus) {
  if (!taskId) {
    throw new Error("taskId 不能为空");
  }
  const tasks =
    Process("models.hv3.stock.inventory_task.Get", {
      wheres: [{ column: "taskId", value: taskId }],
      limit: 1,
    }) || [];
  if (!tasks || tasks.length === 0) {
    throw new Error("盘点任务不存在");
  }
  const task = tasks[0];
  if (
    Array.isArray(fromStatusList) &&
    fromStatusList.length > 0 &&
    !fromStatusList.includes(task.status)
  ) {
    throw new Error(
      `当前任务状态为 ${task.status}，不允许切换到 ${toStatus}`
    );
  }
  const now = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  const updateData = { status: toStatus, updated_at: now };
  if (toStatus === "running" && !task.startTime) {
    updateData.startTime = now;
  }
  if (toStatus === "closed") {
    updateData.endTime = now;
  }
  Process(
    "models.hv3.stock.inventory_task.UpdateWhere",
    { wheres: [{ column: "taskId", value: taskId }] },
    updateData
  );
}

function startTask(payload) {
  try {
    const { taskId } = payload || {};

    // 检查是否已存在 running 状态的任务
    const runningTasks = Process("models.hv3.stock.inventory_task.Get", {
      wheres: [{ column: "status", value: "running" }],
      limit: 1
    }) || [];
    if (runningTasks.length > 0 && runningTasks[0].taskId !== taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        `已存在进行中的盘点任务（${runningTasks[0].taskId}），同一时间只允许一个任务运行`
      );
    }

    changeStatus(taskId, ["draft"], "running");
    return Process(
      "scripts.return.Success",
      null,
      "盘点任务已开始（running）"
    );
  } catch (e) {
    log.Error("%v", "开始盘点任务失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `异常:${e.message}`);
  }
}

function toReviewTask(payload) {
  try {
    const { taskId } = payload || {};
    if (!taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "taskId 不能为空"
      );
    }

    // 状态切换：running -> review
    changeStatus(taskId, ["running"], "review");

    const now = Process(
      "scripts.hv3.utils.time.testCurrentTimeInTimezone"
    );

    // 在结束采集进入复核时，将“未扫的计划内标签”统一标记为缺失(missingData)：
    // 条件：
    //  - 属于当前任务 taskId
    //  - 有快照(snapshotStatus NOT NULL)，即计划内
    //  - scanStatus != 'scanned'（包含 notScanned 或 NULL）
    //  - 当前 checkStatus 为空，避免覆盖已手工标记
    try {
      Process(
        "models.hv3.stock.inventory_task_detail.UpdateWhere",
        {
          wheres: [
            { column: "taskId", value: taskId },
            { column: "snapshotStatus", op: "notnull" },
            { column: "scanStatus", value: "scanned", op: "ne" },
            { column: "checkStatus", op: "null" },
          ],
        },
        {
          checkStatus: "missingData",
          updated_at: now,
        }
      );
    } catch (e) {
      log.Error("%v", "标记未盘为缺失失败:" + e.message);
    }

    // 进入复核后，按最新明细重新统计一次任务汇总（保持头表与明细一致）
    try {
      Process("scripts.hv3.stock.inventory_task.rebuildStatsForTask", taskId);
    } catch (e) {
      log.Error("%v", "复核阶段重算任务统计失败:" + e.message);
    }

    return Process(
      "scripts.return.Success",
      null,
      "盘点任务已进入复核（review）"
    );
  } catch (e) {
    log.Error("%v", "进入复核失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `异常:${e.message}`);
  }
}

function closeTask(payload) {
  try {
    const { taskId } = payload || {};
    changeStatus(taskId, ["review"], "closed");
    return Process(
      "scripts.return.Success",
      null,
      "盘点任务已完成（closed）"
    );
  } catch (e) {
    log.Error("%v", "完成盘点任务失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `异常:${e.message}`);
  }
}

function cancelTask(payload) {
  try {
    const { taskId } = payload || {};
    // 允许 draft 或 running 作废
    changeStatus(taskId, ["draft", "running"], "canceled");
    return Process(
      "scripts.return.Success",
      null,
      "盘点任务已作废（canceled）"
    );
  } catch (e) {
    log.Error("%v", "作废盘点任务失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `异常:${e.message}`);
  }
}

/**
 * 分页查询盘点任务列表
 * payload: { page?, pagesize?, statusList?, keyword?, dateRange?: [start,end] }
 */
function listTasks(payload) {
  try {
    const params = payload || {};
    let page = parseInt(params.page || 1, 10);
    let pagesize = parseInt(params.pagesize || 20, 10);
    if (isNaN(page) || page < 1) page = 1;
    if (isNaN(pagesize) || pagesize < 1) pagesize = 20;

    const wheres = [];

    if (Array.isArray(params.statusList) && params.statusList.length > 0) {
      wheres.push({
        column: "status",
        op: "in",
        value: params.statusList,
      });
    }

    if (params.keyword && String(params.keyword).trim().length > 0) {
      const kw = String(params.keyword).trim();
      wheres.push({
        column: "taskName",
        op: "match",
        value: kw,
      });
    }

    if (Array.isArray(params.dateRange) && params.dateRange.length === 2) {
      const [start, end] = params.dateRange.sort();
      wheres.push({
        column: "created_at",
        op: "ge",
        value: `${start} 00:00:00`,
      });
      wheres.push({
        column: "created_at",
        op: "le",
        value: `${end} 23:59:59`,
      });
    }

    const query = {
      wheres,
      orders: [{ column: "created_at", option: "desc" }],
    };

    const res =
      Process(
        "models.hv3.stock.inventory_task.Paginate",
        query,
        page,
        pagesize
      ) || {};
    const items = res.data || res.items || [];
    const total = res.total || 0;

    return Process(
      "scripts.return.Success",
      {
        page,
        pagesize,
        total,
        items,
      },
      "查询成功"
    );
  } catch (e) {
    log.Error("%v", "查询盘点任务列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 获取盘点任务详情（头 + 简单汇总 + 明细列表）
 * query: {
 *   taskId,
 *   checkStatus?,
 *   operatingRoomID?,
 *   page?,
 *   pagesize?,
 *   keyword?,
 *   scanStatus?,
 *   snapshotStatus?,
 *   latestStatus?,
 *   statusCompareMode? // = 'mismatch' 时，返回全量状态不一致明细，不分页
 * }
 */
function getTaskDetail(
  taskId,
  checkStatus,
  operatingRoomID,
  page,
  pagesize,
  keyword,
  scanStatus,
  snapshotStatus,
  latestStatus,
  statusCompareMode
) {
  try {
    if (!taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "taskId 不能为空"
      );
    }

    const tasks =
      Process("models.hv3.stock.inventory_task.Get", {
        wheres: [{ column: "taskId", value: taskId }],
        limit: 1,
      }) || [];
    if (!tasks || tasks.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "盘点任务不存在"
      );
    }
    const task = tasks[0];
    const taskCreatedAt = task.created_at;

    let p = parseInt(page || 1, 10);
    let ps = parseInt(pagesize || 20, 10);
    if (isNaN(p) || p < 1) p = 1;
    if (isNaN(ps) || ps < 1) ps = 20;

    const isMismatchMode = String(statusCompareMode || "").toLowerCase() === "mismatch";

    const wheres = [{ column: "taskId", value: taskId }];
    if (checkStatus) {
      wheres.push({ column: "checkStatus", value: checkStatus });
    }
    if (operatingRoomID) {
      wheres.push({
        column: "operatingRoomID",
        value: operatingRoomID,
      });
    }
    // 新增筛选条件：关键字多字段模糊搜索
    if (keyword && String(keyword).trim()) {
      const kw = "%" + String(keyword).trim() + "%";
      wheres.push({
        wheres: [
          { column: "rfid", op: "like", value: kw },
          { column: "code", op: "like", value: kw, method: "orwhere" },
          { column: "name", op: "like", value: kw, method: "orwhere" },
          { column: "spec", op: "like", value: kw, method: "orwhere" },
          { column: "manufacturer", op: "like", value: kw, method: "orwhere" },
        ],
      });
    }
    if (scanStatus) {
      wheres.push({ column: "scanStatus", value: scanStatus });
    }
    if (snapshotStatus) {
      wheres.push({ column: "snapshotStatus", value: snapshotStatus });
    }

    let items = [];
    let total = 0;

    if (!isMismatchMode) {
      // 正常模式：保持原有分页逻辑
      const query = {
        wheres,
        orders: [{ column: "id", option: "asc" }],
      };

      const res =
        Process(
          "models.hv3.stock.inventory_task_detail.Paginate",
          query,
          p,
          ps
        ) || {};
      items = res.data || res.items || [];
      total = res.total || 0;

      // 为当前页明细补充"最新库存状态"，来源于库存表 inventory.status
      try {
        const rfids = Array.from(
          new Set(items.map((it) => it.rfid).filter((v) => !!v))
        );
        let latestMap = {};
        if (rfids.length > 0) {
          const latestList =
            Process("models.hv3.stock.inventory.Get", {
              select: ["rfid", "status"],
              wheres: [{ column: "rfid", value: rfids, op: "in" }],
              limit: rfids.length,
            }) || [];
          latestList.forEach((row) => {
            if (row.rfid) {
              latestMap[row.rfid] = row.status || null;
            }
          });
        }
        items.forEach((it) => {
          if (it.rfid && latestMap.hasOwnProperty(it.rfid)) {
            it.latestStatus = latestMap[it.rfid];
          } else {
            it.latestStatus = null;
          }
        });
        // latestStatus 仅在当前页数据中过滤
        if (latestStatus) {
          items = items.filter((it) => it.latestStatus === latestStatus);
        }
      } catch (e) {
        log.Error("%v", "获取最新库存状态失败:" + e.message);
        items.forEach((it) => {
          if (typeof it.latestStatus === "undefined") {
            it.latestStatus = null;
          }
        });
      }

      // 为快照状态为"取用"的明细补充最后一次取用人和取用时间
      try {
        const takenRfids = items
          .filter((it) => it.snapshotStatus === "taken" && it.rfid)
          .map((it) => it.rfid);
        if (takenRfids.length > 0) {
          // 查询这些 rfid 的最后一次取用记录
          const takeDetails =
            Process("models.hv3.log.take_and_return_detail.Get", {
              select: ["rfid", "operationRecordId", "created_at"],
              wheres: [
                { column: "rfid", value: takenRfids, op: "in" },
                { column: "type", value: "take" },
              ],
              orders: [{ column: "created_at", option: "desc" }],
              limit: takenRfids.length * 10, // 每个 rfid 可能有多条记录，取足够多
            }) || [];

          // 按 rfid 分组，取最新的一条
          const lastTakeMap = {};
          takeDetails.forEach((row) => {
            if (row.rfid && !lastTakeMap[row.rfid]) {
              lastTakeMap[row.rfid] = row;
            }
          });

          // 收集需要查询的 operationRecordId
          const recordIds = Array.from(
            new Set(
              Object.values(lastTakeMap)
                .map((r) => r.operationRecordId)
                .filter((v) => !!v)
            )
          );

          // 查询取用主表获取操作人ID
          let operatorMap = {};
          if (recordIds.length > 0) {
            const takeRecords =
              Process("models.hv3.log.take_and_return.Get", {
                select: ["id", "operatorId"],
                wheres: [{ column: "id", value: recordIds, op: "in" }],
                limit: recordIds.length,
              }) || [];
            takeRecords.forEach((rec) => {
              if (rec.id) {
                operatorMap[rec.id] = rec.operatorId;
              }
            });
          }

          // 收集需要查询的用户ID
          const userIds = Array.from(
            new Set(Object.values(operatorMap).filter((v) => !!v))
          );

          // 查询用户姓名
          let userNameMap = {};
          if (userIds.length > 0) {
            const users =
              Process("models.admin.user.Get", {
                select: ["id", "name"],
                wheres: [{ column: "id", value: userIds, op: "in" }],
                limit: userIds.length,
              }) || [];
            users.forEach((u) => {
              if (u.id) {
                userNameMap[u.id] = u.name || "";
              }
            });
          }

          // 填充到明细数据
          items.forEach((it) => {
            if (it.snapshotStatus === "taken" && it.rfid && lastTakeMap[it.rfid]) {
              const takeRecord = lastTakeMap[it.rfid];
              it.lastTakeTime = takeRecord.created_at || null;
              const recordId = takeRecord.operationRecordId;
              const operatorId = recordId ? operatorMap[recordId] : null;
              it.lastTakeOperatorName = operatorId ? (userNameMap[operatorId] || "") : "";
            } else {
              it.lastTakeTime = null;
              it.lastTakeOperatorName = "";
            }
          });
        } else {
          // 没有取用状态的明细，统一设置为空
          items.forEach((it) => {
            it.lastTakeTime = null;
            it.lastTakeOperatorName = "";
          });
        }
      } catch (e) {
        log.Error("%v", "获取最后取用信息失败:" + e.message);
        items.forEach((it) => {
          if (typeof it.lastTakeTime === "undefined") {
            it.lastTakeTime = null;
          }
          if (typeof it.lastTakeOperatorName === "undefined") {
            it.lastTakeOperatorName = "";
          }
        });
      }
    } else {
      // 一键比对模式：全量不一致明细，不分页
      // 1) 找出任务创建之后有流水变动的 RFID
      let movementRfids = [];
      try {
        const movements =
          Process("models.hv3.stock.stock_movement.Get", {
            select: ["rfid"],
            wheres: [
              { column: "rfid", op: "ne", value: null },
              { column: "rfid", op: "ne", value: "" },
              { column: "created_at", op: "ge", value: taskCreatedAt },
            ],
            limit: 1000000,
          }) || [];
        const rfidSet = {};
        movements.forEach((m) => {
          if (m.rfid) {
            rfidSet[m.rfid] = true;
          }
        });
        movementRfids = Object.keys(rfidSet);
      } catch (e) {
        log.Error("%v", "查询 stock_movement 失败:" + e.message);
      }

      if (movementRfids.length === 0) {
        items = [];
        total = 0;
      } else {
        // 2) 在当前任务明细中筛出这些 RFID 的行 + 其他筛选条件
        const mismatchWheres = wheres.slice();
        mismatchWheres.push({
          column: "rfid",
          value: movementRfids,
          op: "in",
        });
        // 3) 获取这些明细对应的最新库存状态
        const detailList =
          Process("models.hv3.stock.inventory_task_detail.Get", {
            wheres: mismatchWheres,
            orders: [{ column: "id", option: "asc" }],
          }) || [];

        let latestMap = {};
        try {
          const rfids = Array.from(
            new Set(detailList.map((it) => it.rfid).filter((v) => !!v))
          );
          if (rfids.length > 0) {
            const latestList =
              Process("models.hv3.stock.inventory.Get", {
                select: ["rfid", "status"],
                wheres: [{ column: "rfid", value: rfids, op: "in" }],
                limit: rfids.length,
              }) || [];
            latestList.forEach((row) => {
              if (row.rfid) {
                latestMap[row.rfid] = row.status || null;
              }
            });
          }
        } catch (e) {
          log.Error("%v", "获取最新库存状态失败:" + e.message);
        }

        // 4) 只保留 snapshotStatus 与最新状态不一致的明细
        items = [];
        detailList.forEach((it) => {
          const latest = it.rfid ? latestMap[it.rfid] : null;
          it.latestStatus =
            typeof latest === "undefined" ? null : latest;
          if (it.snapshotStatus && latest && it.snapshotStatus !== latest) {
            items.push(it);
          }
        });
        total = items.length;
      }

      // 一键比对模式下，不做分页，page 固定为 1，pagesize 为总条数
      p = 1;
      ps = total;
    }

    // 汇总统计：
    // 优先使用任务头上的统计字段；当头表字段缺失或为 0 时，回退到明细表实时统计，
    // 避免出现“明细已盘但汇总始终为 0”的情况。
    let plannedCount = Number(task.plannedCount || 0);
    let scannedCount = Number(task.scannedCount || 0);
    let normalCount = Number(task.normalCount || 0);
    let missingCount = Number(task.missingCount || 0);
    let surplusCount = Number(task.surplusCount || 0);

    try {
      const needRecalcPlanned = !plannedCount || plannedCount < 0;
      const needRecalcScanned = !scannedCount || scannedCount < 0;
      const needRecalcNormal = !normalCount || normalCount < 0;
      const needRecalcSurplus = surplusCount < 0;

      if (needRecalcPlanned) {
        plannedCount = countInventoryTaskDetails([
          { column: "taskId", value: taskId },
          { column: "snapshotStatus", op: "notnull" },
        ]);
      }

      if (needRecalcScanned) {
        // Web 端期望“已盘数量” = 所有 scanStatus=scanned 的唯一码数量（含盈余）
        scannedCount = countInventoryTaskDetails([
          { column: "taskId", value: taskId },
          { column: "scanStatus", value: "scanned" },
        ]);
      }

      if (needRecalcNormal) {
        normalCount = countInventoryTaskDetails([
          { column: "taskId", value: taskId },
          { column: "snapshotStatus", op: "notnull" },
          { column: "checkStatus", value: "normal" },
        ]);
      }

      if (needRecalcSurplus) {
        surplusCount = countInventoryTaskDetails([
          { column: "taskId", value: taskId },
          { column: "snapshotStatus", op: "null" },
          { column: "checkStatus", value: "overData" },
        ]);
      }
    } catch (e) {
      log.Error("%v", "重新统计盘点任务汇总失败:" + e.message);
    }

    // 缺失数量 = 计划内未正常的数量
    missingCount = plannedCount > normalCount ? plannedCount - normalCount : 0;

    const summary = {
      plannedCount,
      scannedCount,
      normalCount,
      missingCount,
      surplusCount,
    };

    return Process(
      "scripts.return.Success",
      {
        task,
        summary,
        detail: {
          page: p,
          pagesize: ps,
          total,
          items,
        },
      },
      "查询成功"
    );
  } catch (e) {
    log.Error("%v", "获取盘点任务详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 提交盘点扫描批次
 * payload: {
 *   taskId: string,
 *   rfidList?: string[],
 *   barcodeList?: string[],
 *   deviceId?: string,
 *   deviceName?: string,
 *   userId?: number,
 *   userName?: string
 * }
 *
 * 返回：当前任务的简要统计汇总
 */
function submitScanBatch(payload) {
  try {
    const {
      taskId,
      rfidList,
      deviceId,
      deviceName,
      userId,
      userName,
    } = payload || {};

    if (!taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "taskId 不能为空"
      );
    }

    // 采集到的唯一码列表（RFID 或扫码的唯一标识，统一按 rfidList 处理）
    const codes = Array.isArray(rfidList)
      ? Array.from(new Set(rfidList.filter((v) => !!v)))
      : [];
    if (codes.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "rfidList 不能为空"
      );
    }

    // 读取任务并校验状态
    const tasks =
      Process("models.hv3.stock.inventory_task.Get", {
        wheres: [{ column: "taskId", value: taskId }],
        limit: 1,
      }) || [];
    if (!tasks || tasks.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "盘点任务不存在"
      );
    }
    const task = tasks[0];
    if (task.status !== "running") {
      return Process(
        "scripts.return.Error",
        null,
        400,
        `当前任务状态为 ${task.status}，不允许提交扫描批次`
      );
    }

    const now = Process(
      "scripts.hv3.utils.time.testCurrentTimeInTimezone"
    );

    // 写入批次记录
    try {
      Process("models.hv3.stock.inventory_scan_batch.Create", {
        taskId,
        deviceId: deviceId || "",
        deviceName: deviceName || "",
        userId: userId || null,
        userName: userName || "",
        rfidList: codes,
        submittedAt: now,
        created_at: now,
        updated_at: now,
      });
    } catch (e) {
      log.Error("%v", "写入盘点扫描批次失败:" + e.message);
    }

    // 批量查找已存在的明细（按 rfid）
    let detailMap = {};
    if (codes.length > 0) {
      const inBatchSize = getSafeInBatchSize();
      const codeChunks = splitToChunks(codes, inBatchSize);
      codeChunks.forEach((chunk) => {
        const details =
          Process("models.hv3.stock.inventory_task_detail.Get", {
            wheres: [
              { column: "taskId", value: taskId },
              { column: "rfid", value: chunk, op: "in" },
            ],
            limit: chunk.length,
          }) || [];
        details.forEach((d) => {
          if (d.rfid) detailMap[d.rfid] = d;
        });
      });
    }

    // 处理已在快照中的 RFID：标记为 scanned + normal
    const scannedRfidsInSnapshot = [];
    codes.forEach((rfid) => {
      const row = detailMap[rfid];
      if (!row) return;
      scannedRfidsInSnapshot.push(rfid);
    });
    if (scannedRfidsInSnapshot.length > 0) {
      const inBatchSize = getSafeInBatchSize();
      const chunks = splitToChunks(scannedRfidsInSnapshot, inBatchSize);
      chunks.forEach((chunk) => {
        Process(
          "models.hv3.stock.inventory_task_detail.UpdateWhere",
          {
            wheres: [
              { column: "taskId", value: taskId },
              { column: "rfid", value: chunk, op: "in" },
            ],
          },
          {
            scanStatus: "scanned",
            checkStatus: "normal",
            lastScannedAt: now,
          }
        );
      });
      // 【性能优化】首次扫描时间批量更新：收集需要更新的RFID，一次性更新
      const rfidsNeedFirstScan = scannedRfidsInSnapshot.filter((rfid) => {
        const row = detailMap[rfid];
        return row && !row.firstScannedAt;
      });
      if (rfidsNeedFirstScan.length > 0) {
        try {
          const firstScanChunks = splitToChunks(rfidsNeedFirstScan, inBatchSize);
          firstScanChunks.forEach((chunk) => {
            Process(
              "models.hv3.stock.inventory_task_detail.UpdateWhere",
              {
                wheres: [
                  { column: "taskId", value: taskId },
                  { column: "rfid", value: chunk, op: "in" },
                ],
              },
              { firstScannedAt: now }
            );
          });
        } catch (e) {
          log.Error("%v", "批量更新首次扫描时间失败:" + e.message);
        }
      }
    }

    // 【性能优化】处理不在快照中的 RFID：批量生成盈余行
    const overCodes = codes.filter(
      (rfid) => !detailMap.hasOwnProperty(rfid)
    );
    if (overCodes.length > 0) {
      // 批量准备盈余行数据
      const overDataRecords = overCodes.map((code) => ({
        taskId,
        rfid: code,
        code: "",
        name: "",
        spec: "",
        brand: "",
        manufacturer: "",
        batch: "",
        expiryDate: "",
        unit: "",
        price: "",
        participateInventory: true,
        snapshotStatus: null,
        scanStatus: "scanned",
        checkStatus: "overData",
        firstScannedAt: now,
        lastScannedAt: now,
        diffMark: "none",
        diffRemark: "",
        created_at: now,
        updated_at: now,
      }));
      // 批量插入
      try {
        const { columns, values } = Process('utils.arr.split', overDataRecords);
        // SQLite 兼容：分批 Insert，避免 `too many SQL variables`
        batchInsert('models.hv3.stock.inventory_task_detail.Insert', columns, values);
      } catch (e) {
        log.Error("%v", "批量插入盈余行失败:" + e.message);
      }
    }

    // 暂不处理 barcodeList 对应的非 RFID 盘点，后续可按 code 聚合扩展

    // 统计刷新：
    //  plannedCount：使用任务头上已有值（创建时确定，不含盈余行）
    //                若头表异常(<=0)，则以快照行总数为准
    //  scannedCount：所有 scanStatus=scanned 的唯一码总数（含盈余行）
    //                ——与 PDA 累计提交的唯一码数量保持一致
    //  normalCount：快照行(checkStatus=normal)数量（等价于“计划内已盘且正常”的数量）
    //  surplusCount：盈余行(snapshotStatus IS NULL AND checkStatus=overData)数量
    //  missingCount：plannedCount - normalCount（计划内未正常的数量）
    let plannedCount = Number(task.plannedCount || 0);
    let scannedCount = 0;
    let normalCount = 0;
    let surplusCount = 0;
    try {
      // 计划内已扫描 + 正常数量：仅统计快照行
      const scannedPlanned = countInventoryTaskDetails([
        { column: "taskId", value: taskId },
        { column: "snapshotStatus", op: "notnull" },
        { column: "scanStatus", value: "scanned" },
      ]);
      normalCount = countInventoryTaskDetails([
        { column: "taskId", value: taskId },
        { column: "snapshotStatus", op: "notnull" },
        { column: "checkStatus", value: "normal" },
      ]);
      surplusCount = countInventoryTaskDetails([
        { column: "taskId", value: taskId },
        { column: "snapshotStatus", op: "null" },
        { column: "checkStatus", value: "overData" },
      ]);
      if (!plannedCount || plannedCount < 0) {
        // 若任务头上 plannedCount 异常，则以快照行总数为准
        plannedCount = countInventoryTaskDetails([
          { column: "taskId", value: taskId },
          { column: "snapshotStatus", op: "notnull" },
        ]);
      }
      // 所有已扫描唯一码数量（含盈余）：与 PDA 提交记录保持一致
      scannedCount = countInventoryTaskDetails([
        { column: "taskId", value: taskId },
        { column: "scanStatus", value: "scanned" },
      ]) || scannedPlanned;
    } catch (e) {
      log.Error("%v", "统计盘点任务明细失败:" + e.message);
    }
    const missingCount = plannedCount > normalCount
      ? plannedCount - normalCount
      : 0;

    // 更新任务头统计
    try {
      Process(
        "models.hv3.stock.inventory_task.UpdateWhere",
        { wheres: [{ column: "taskId", value: taskId }] },
        {
          plannedCount,
          scannedCount,
          normalCount,
          missingCount,
          surplusCount,
          updated_at: now,
        }
      );
    } catch (e) {
      log.Error("%v", "更新盘点任务统计失败:" + e.message);
    }

    return Process(
      "scripts.return.Success",
      {
        taskId,
        plannedCount,
        scannedCount,
        normalCount,
        missingCount,
        surplusCount,
      },
      "提交盘点扫描批次成功"
    );
  } catch (e) {
    log.Error("%v", "提交盘点扫描批次失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 批量标记盘点差异（仅记录 diffMark/diffRemark 和操作人，不改库存）
 * payload: {
 *   taskId: string,
 *   items: Array<{ detailId: number, diffMark: 'none'|'profit'|'loss', diffRemark?: string }>,
 *   userId?: number,
 *   userName?: string
 * }
 */
function markDiff(payload) {
  try {
    const { taskId, items, userId, userName } = payload || {};
    if (!taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "taskId 不能为空"
      );
    }
    if (!Array.isArray(items) || items.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "items 不能为空"
      );
    }

    const tasks =
      Process("models.hv3.stock.inventory_task.Get", {
        wheres: [{ column: "taskId", value: taskId }],
        limit: 1,
      }) || [];
    if (!tasks || tasks.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "盘点任务不存在"
      );
    }
    const task = tasks[0];
    if (task.status !== "review") {
      return Process(
        "scripts.return.Error",
        null,
        400,
        `当前任务状态为 ${task.status}，仅在复核中(review)状态允许标记差异`
      );
    }

    const allowedMarks = { none: true, profit: true, loss: true };
    const ids = [];
    const markMap = {};
    items.forEach((it) => {
      const id = it && it.detailId;
      const mark = it && it.diffMark;
      if (!id || !allowedMarks[String(mark)]) {
        return;
      }
      ids.push(id);
      markMap[id] = {
        diffMark: String(mark),
        diffRemark: it.diffRemark ? String(it.diffRemark) : "",
      };
    });

    if (ids.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "无有效标记项"
      );
    }

    const now = Process(
      "scripts.hv3.utils.time.testCurrentTimeInTimezone"
    );

    // 获取当前系统用户信息（若未随 payload 传入）
    let opId = userId || null;
    let opName = userName || "";
    try {
      if (!opId) {
        const ctxUser =
          Process("user.Current") || null;
        if (ctxUser && ctxUser.id) {
          opId = ctxUser.id;
          opName = ctxUser.name || ctxUser.username || "";
        }
      }
    } catch (e) {
      log.Error("%v", "获取当前用户信息失败:" + e.message);
    }

    const batchSize = 200;
    for (let i = 0; i < ids.length; i += batchSize) {
      const sliceIds = ids.slice(i, i + batchSize);
      const details =
        Process("models.hv3.stock.inventory_task_detail.Get", {
          wheres: [
            { column: "taskId", value: taskId },
            { column: "id", value: sliceIds, op: "in" },
          ],
          limit: sliceIds.length,
        }) || [];

      // 【性能优化】按 (diffMark, diffRemark) 分组，批量更新相同配置的记录
      const groupedByConfig = {};
      details.forEach((row) => {
        const cfg = markMap[row.id];
        if (!cfg) return;
        const key = `${cfg.diffMark}|||${cfg.diffRemark}`;
        if (!groupedByConfig[key]) {
          groupedByConfig[key] = {
            diffMark: cfg.diffMark,
            diffRemark: cfg.diffRemark,
            ids: []
          };
        }
        groupedByConfig[key].ids.push(row.id);
      });

      // 对每组执行一次批量更新
      Object.values(groupedByConfig).forEach((group) => {
        if (group.ids.length === 0) return;
        try {
          Process(
            "models.hv3.stock.inventory_task_detail.UpdateWhere",
            {
              wheres: [
                { column: "taskId", value: taskId },
                { column: "id", value: group.ids, op: "in" },
              ],
            },
            {
              diffMark: group.diffMark,
              diffRemark: group.diffRemark,
              lastDiffUserId: opId,
              lastDiffUserName: opName,
              lastDiffAt: now,
              updated_at: now,
            }
          );
        } catch (e) {
          log.Error("%v", "批量更新差异标记失败:" + e.message);
        }
      });
    }

    return Process(
      "scripts.return.Success",
      null,
      "标记成功"
    );
  } catch (e) {
    log.Error("%v", "标记盘点差异失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 工具函数：按明细重建单个盘点任务的统计字段。
 * 用途：修复历史任务统计不一致问题，可通过
 *   yao run scripts.hv3.stock.inventory_task.rebuildStatsForTask 'PD20251208131543'
 * 的方式单任务执行。
 */
function rebuildStatsForTask(taskId) {
  try {
    if (!taskId) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "taskId 不能为空"
      );
    }

    const tasks =
      Process("models.hv3.stock.inventory_task.Get", {
        wheres: [{ column: "taskId", value: taskId }],
        limit: 1,
      }) || [];
    if (!tasks || tasks.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "盘点任务不存在"
      );
    }

    const plannedCount = countInventoryTaskDetails([
      { column: "taskId", value: taskId },
      { column: "snapshotStatus", op: "notnull" },
    ]);
    const scannedCount = countInventoryTaskDetails([
      { column: "taskId", value: taskId },
      { column: "scanStatus", value: "scanned" },
    ]);
    const normalCount = countInventoryTaskDetails([
      { column: "taskId", value: taskId },
      { column: "snapshotStatus", op: "notnull" },
      { column: "checkStatus", value: "normal" },
    ]);
    const surplusCount = countInventoryTaskDetails([
      { column: "taskId", value: taskId },
      { column: "snapshotStatus", op: "null" },
      { column: "checkStatus", value: "overData" },
    ]);
    const missingCount =
      plannedCount > normalCount ? plannedCount - normalCount : 0;

    const now = Process(
      "scripts.hv3.utils.time.testCurrentTimeInTimezone"
    );
    try {
      Process(
        "models.hv3.stock.inventory_task.UpdateWhere",
        { wheres: [{ column: "taskId", value: taskId }] },
        {
          plannedCount,
          scannedCount,
          normalCount,
          missingCount,
          surplusCount,
          updated_at: now,
        }
      );
    } catch (e) {
      log.Error("%v", "重建盘点任务统计失败:" + e.message);
    }

    return Process(
      "scripts.return.Success",
      {
        taskId,
        plannedCount,
        scannedCount,
        normalCount,
        missingCount,
        surplusCount,
      },
      "重算盘点任务统计成功"
    );
  } catch (e) {
    log.Error("%v", "重建盘点任务统计异常:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
