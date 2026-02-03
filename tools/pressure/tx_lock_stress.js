/*
  Pressure test: nested transactions & SQLite lock contention
  - Coverage: login/logout log, take/return, transfer, inventory task (scan), inbound seed, return order, nested tx
  - Output: success/failure counts + DB_METRIC summary

  Example:
  BASE_URL="http://localhost:5099" \
  DOCKER_CONTAINER="hcw_yao_sqlite" \
  CONCURRENCY_LIST="5,10,20" DURATION_SEC="60" \
  SCENARIOS="login_log,take_return,transfer,inventory_task,inventory_scan,inbound_seed,return_order,tx_nested,login_flush" \
  node "tools/pressure/tx_lock_stress.js"
*/

const { exec } = require("child_process");
const fs = require("fs");

const BASE_URL = process.env.BASE_URL || "http://localhost:5099";
const DOCKER_CONTAINER = process.env.DOCKER_CONTAINER || "hcw_yao_sqlite";
const HTTP_TIMEOUT_MS = Number(process.env.HTTP_TIMEOUT_MS || 8000);
const EXEC_TIMEOUT_MS = Number(process.env.EXEC_TIMEOUT_MS || 60000);
const BUSY_RETRY = Number(process.env.BUSY_RETRY || 2);
const BUSY_RETRY_DELAY_MS = Number(process.env.BUSY_RETRY_DELAY_MS || 200);
const CLEAN_INVENTORY_TASKS = String(process.env.CLEAN_INVENTORY_TASKS || "true").toLowerCase() !== "false";
const INVENTORY_PAGE_SIZE = Number(process.env.INVENTORY_PAGE_SIZE || 500);
const INVENTORY_PAGES = Number(process.env.INVENTORY_PAGES || 3);
const TRANSFER_WAIT_MS = Number(process.env.TRANSFER_WAIT_MS || 15000);
const PRESSURE_CODE_PREFIX = process.env.PRESSURE_CODE_PREFIX || "PT_PRESSURE";
const RETURN_CODE_PREFIX = process.env.RETURN_CODE_PREFIX || "PT_PRESSURE_RETURN";
const CONCURRENCY_LIST = (process.env.CONCURRENCY_LIST || "5,10").split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n) && n > 0);
const DURATION_SEC = Number(process.env.DURATION_SEC || 60);
const SCENARIOS = (process.env.SCENARIOS || "login_log,take_return,transfer,inventory_task,inventory_scan,inbound_seed,return_order,tx_nested,login_flush").split(",").map((s) => s.trim()).filter(Boolean);
const LOG_PATH = process.env.LOG_PATH || "";
const LOG_TAIL_LINES = Number(process.env.LOG_TAIL_LINES || 200000);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    let body = null;
    try {
      body = await res.json();
    } catch (e) {
      body = { status: -1, message: "invalid json" };
    }
    return { status: res.status, body };
  } catch (e) {
    return { status: -1, body: { status: -1, message: e && e.message ? e.message : "fetch failed" } };
  } finally {
    clearTimeout(timer);
  }
}

function isBusyResponse(res) {
  if (!res || !res.body) return false;
  const msg = String(res.body.message || "");
  return res.body.status === 503 || /busy|繁忙/i.test(msg);
}

async function retryOnBusy(fn) {
  let last = null;
  for (let i = 0; i <= BUSY_RETRY; i++) {
    last = await fn();
    if (!isBusyResponse(last)) return last;
    if (i < BUSY_RETRY) await sleep(BUSY_RETRY_DELAY_MS);
  }
  return last;
}

async function loginAmis() {
  const res = await fetchJson(`${BASE_URL}/api/v1/amis/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userName: "管理员", password: "A123456p+" })
  });
  if (!res.body || res.body.status !== 200) {
    throw new Error(`login failed: ${JSON.stringify(res.body)}`);
  }
  return res.body.data.token;
}

async function getInventory(token) {
  const all = [];
  for (let page = 1; page <= INVENTORY_PAGES; page++) {
    const res = await fetchJson(`${BASE_URL}/api/stock/getAllConsumables`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({ page: page, pagesize: INVENTORY_PAGE_SIZE })
    });
    if (!res.body || res.body.status !== 200) {
      throw new Error(`getAllConsumables failed: ${JSON.stringify(res.body)}`);
    }
    const items = (res.body.data && res.body.data.data) || [];
    all.push(...items);
    if (items.length < INVENTORY_PAGE_SIZE) break;
  }
  return all;
}

async function getLocations(token) {
  const res = await fetchJson(`${BASE_URL}/api/locations/list`, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`
    }
  });
  if (!res.body || res.body.status !== 200) {
    throw new Error(`locations list failed: ${JSON.stringify(res.body)}`);
  }
  return (res.body.data && res.body.data.items) || [];
}

async function cleanupInventoryTasks(token) {
  const res = await fetchJson(`${BASE_URL}/api/inventoryTask/list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ page: 1, pagesize: 200, statusList: ["draft", "running", "review"] })
  });
  if (!res.body || res.body.status !== 200) return false;
  const items = (res.body.data && res.body.data.data) || [];
  for (const task of items) {
    const taskId = task && task.taskId;
    const status = task && task.status;
    if (!taskId) continue;
    if (status === "review") {
      await retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/close`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ taskId })
      }));
    } else {
      await retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ taskId })
      }));
    }
  }
  return true;
}

function pickFirst(arr) {
  return Array.isArray(arr) && arr.length > 0 ? arr[0] : null;
}

function isReservedPressureItem(item) {
  if (!item || !item.code) return false;
  const code = String(item.code || "");
  return code.startsWith(PRESSURE_CODE_PREFIX) || code.startsWith(RETURN_CODE_PREFIX);
}

function buildTransferState(items, centers) {
  const centerIds = (centers || []).map((c) => String(c.id));
  const pools = {};
  centerIds.forEach((id) => {
    pools[id] = [];
  });
  (items || []).forEach((it) => {
    const locId = String(it.current_location_id || "");
    if (!locId || !pools[locId]) return;
    pools[locId].push({ rfid: it.rfid });
  });
  const activeCenters = centerIds.filter((id) => (pools[id] || []).length > 0);
  return { centerIds: activeCenters, pools, pickIdx: 0 };
}

function pickTransferCandidate(state) {
  if (!state || !state.centerIds || state.centerIds.length < 2) return null;
  const fromId = state.centerIds[state.pickIdx % 2];
  const toId = state.centerIds[(state.pickIdx + 1) % 2];
  state.pickIdx += 1;
  const pool = state.pools[fromId] || [];
  if (pool.length === 0) return null;
  const item = pool.shift();
  return { fromId, toId, rfid: item.rfid };
}

function restoreTransferCandidate(state, candidate) {
  if (!state || !candidate) return;
  const pool = state.pools[candidate.fromId];
  if (!pool) return;
  pool.push({ rfid: candidate.rfid });
}

function commitTransferCandidate(state, candidate) {
  if (!state || !candidate) return;
  const pool = state.pools[candidate.toId];
  if (!pool) return;
  pool.push({ rfid: candidate.rfid });
}

function fmtTime(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function buildTakeReturnPayload(items) {
  const now = new Date();
  const openDoorTime = fmtTime(now);
  const closeDoorTime = fmtTime(new Date(now.getTime() + 5 * 1000));
  const first = items[0] || {};
  const toLoc = Number(first.current_location_id || first.current_location_id || 1);
  return {
    userID: 1,
    openDoorTime,
    closeDoorTime,
    cabinetID: Number(first.cabinetID || 1),
    operationroomId: first.operatingRoomID || null,
    from_location_id: null,
    to_location_id: toLoc,
    takeList: items.map((item) => ({
      rfid: item.rfid,
      name: item.name,
      code: item.code,
      brand: item.brand,
      spec: item.spec,
      manufacturer: item.manufacturer,
      unit: item.unit,
      batch: item.batch,
      expiryDate: item.expiryDate,
      productionDate: item.productionDate
    })),
    returnList: []
  };
}

async function sendTakeReturn(token, items) {
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/stock/createTakeAndReturnLog`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(buildTakeReturnPayload(items))
  }));
}

async function sendLoginLog() {
  const payload = {
    userID: 1,
    type: Math.random() > 0.5 ? "login" : "logout",
    way: "account",
    result: "success"
  };
  return fetchJson(`${BASE_URL}/api/log/addlog`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

async function sendTransfer(token, toLocationId, rfids) {
  const payload = {
    to_location_id: toLocationId,
    rfid_list: rfids,
    reason: "pressure_test",
    operator_id: 1,
    device_id: "pressure",
    wait_ms: TRANSFER_WAIT_MS
  };
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/transfer/submit_from_pda`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }));
}

async function sendReturnOrder(token, list, targetLocationId) {
  const payload = {
    list: list.map((x) => ({ rfid: x.rfid })),
    type: "noOrder",
    userID: 1,
    reason: "pressure_test",
    target_location_id: targetLocationId != null ? targetLocationId : null
  };
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/stock/createReturnOrder`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }));
}

async function createInventoryTask(token, roomIds) {
  const payload = {
    taskName: "pressure_task",
    operatingRoomIDs: roomIds,
    remark: "pressure",
    userID: 1
  };
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/create`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }));
}

async function startInventoryTask(token, taskId) {
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ taskId })
  }));
}

async function submitScanBatch(token, taskId, rfidList) {
  const payload = {
    taskId,
    rfidList: rfidList,
    deviceId: "pressure",
    deviceName: "pressure",
    userId: 1,
    userName: "pressure"
  };
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/submitScanBatch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }));
}

async function toReviewTask(token, taskId) {
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/toReview`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ taskId })
  }));
}

async function closeTask(token, taskId) {
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/close`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ taskId })
  }));
}

async function cancelInventoryTask(token, taskId) {
  const payload = { taskId };
  return retryOnBusy(() => fetchJson(`${BASE_URL}/api/inventoryTask/cancel`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  }));
}

function execCmd(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, { maxBuffer: 10 * 1024 * 1024, timeout: EXEC_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve({ stdout, stderr });
    });
  });
}

async function runNestedTxOnce() {
  const cmd = `docker exec "${DOCKER_CONTAINER}" "/data/app/yao" run scripts.hv3.tools.repro_tx_lock.reproNestedTx`;
  return execCmd(cmd);
}

async function flushLoginQueueOnce() {
  const cmd = `docker exec "${DOCKER_CONTAINER}" "/data/app/yao" run scripts.hv3.log.login.FlushQueue`;
  return execCmd(cmd);
}

async function seedInboundOnce(targetLocationId, count) {
  const codePrefix = arguments.length > 2 && arguments[2] ? String(arguments[2]) : PRESSURE_CODE_PREFIX;
  const namePrefix = arguments.length > 3 && arguments[3] ? String(arguments[3]) : "pressure_test";
  const payload = {
    count: count || 20,
    target_location_id: targetLocationId,
    codePrefix,
    namePrefix,
    cabinetID: 0
  };
  const jsonArg = JSON.stringify(payload).replace(/\"/g, "\\\"");
  const cmd = `docker exec "${DOCKER_CONTAINER}" "/data/app/yao" run scripts.hv3.tools.pressure_inbound.SeedNoOrderInbound "::${jsonArg}"`;
  return execCmd(cmd);
}

async function runScenario(name, worker, concurrency, durationSec) {
  const stopAt = Date.now() + durationSec * 1000;
  let ok = 0;
  let fail = 0;
  async function loop() {
    while (Date.now() < stopAt) {
      try {
        const res = await worker();
        if (res && res.body && res.body.status === 200) {
          ok++;
        } else {
          fail++;
        }
      } catch (e) {
        fail++;
      }
    }
  }
  const workers = Array.from({ length: concurrency }, () => loop());
  await Promise.all(workers);
  return { name, concurrency, durationSec, ok, fail };
}

function parseMetricLines(content) {
  const lines = content.split(/\r?\n/);
  const metrics = { lock_wait: [], lock_hold: [], tx: [], lock_skip: [] };
  const errors = [];
  const re = /\[DB_METRIC\]\s+(\w+)\s+(\{.*\})/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const type = m[1];
    let obj = null;
    try {
      obj = JSON.parse(m[2]);
    } catch (e) {
      errors.push(line);
      continue;
    }
    if (type === "lock_wait") metrics.lock_wait.push(obj);
    else if (type === "lock_hold") metrics.lock_hold.push(obj);
    else if (type === "tx") metrics.tx.push(obj);
    else if (type === "lock_skip") metrics.lock_skip.push(obj);
  }
  return { metrics, errors };
}

function quantile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const idx = Math.floor((sorted.length - 1) * p);
  return sorted[idx];
}

function summarize(values) {
  if (!values.length) return { count: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    avg: Math.round((sum / values.length) * 100) / 100,
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    p99: quantile(values, 0.99)
  };
}

async function loadLogContent() {
  if (LOG_PATH && fs.existsSync(LOG_PATH)) {
    return fs.readFileSync(LOG_PATH, "utf-8");
  }
  const cmd = `docker exec "${DOCKER_CONTAINER}" sh -lc "tail -n ${LOG_TAIL_LINES} /data/app/logs/application.log"`;
  const res = await execCmd(cmd);
  return res.stdout || "";
}

async function main() {
  console.log("BASE_URL:", BASE_URL);
  console.log("SCENARIOS:", SCENARIOS.join(","));
  console.log("CONCURRENCY_LIST:", CONCURRENCY_LIST.join(","));

  let token = null;
  let inventory = [];
  let locations = [];
  try {
    token = await loginAmis();
    inventory = await getInventory(token);
    locations = await getLocations(token);
  } catch (e) {
    console.log("init failed:", e.message);
  }

  const usableItems = inventory.filter((i) => i && i.rfid && i.cabinetID);
  const centers = locations.filter((l) => l && l.type === "center" && l.is_active !== false);
  const rooms = locations.filter((l) => l && l.type === "room" && l.is_active !== false);
  const center = pickFirst(centers);
  const centerIdSet = new Set((centers || []).map((c) => String(c.id)));
  let usableInStockItems = usableItems.filter((i) => i && i.status === "inStock" && !isReservedPressureItem(i));
  const usableTakeItems = usableItems.filter((i) => i && i.status === "inStock" && !centerIdSet.has(String(i.current_location_id || "")) && !isReservedPressureItem(i));
  let testPool = inventory.filter((i) => i && i.code && String(i.code).startsWith(RETURN_CODE_PREFIX) && i.rfid);
  function refreshTestPool() {
    testPool = inventory.filter((i) => i && i.code && String(i.code).startsWith(RETURN_CODE_PREFIX) && i.rfid);
  }

  let transferState = buildTransferState(usableInStockItems, centers);

  for (const concurrency of CONCURRENCY_LIST) {
    console.log(`\n=== concurrency ${concurrency}, duration ${DURATION_SEC}s ===`);

    if (SCENARIOS.includes("login_log")) {
      const res = await runScenario("login_log", () => sendLoginLog(), concurrency, DURATION_SEC);
      console.log(res);
    }

    if (SCENARIOS.includes("inbound_seed")) {
      if (!center) {
        console.log("inbound_seed: skip (no active center location)");
      } else {
        const total = Math.max(2, Math.floor(concurrency / 2));
        const batch = [];
        for (let i = 0; i < total; i++) batch.push(seedInboundOnce(center.id, 10));
        try {
          await Promise.all(batch);
          if (token) inventory = await getInventory(token);
          refreshTestPool();
          console.log({ name: "inbound_seed", total, ok: total, fail: 0 });
        } catch (e) {
          console.log({ name: "inbound_seed", total, ok: 0, fail: total, err: e.message });
        }
      }
    }

    if (SCENARIOS.includes("take_return")) {
      if (!token || usableTakeItems.length === 0) {
        console.log("take_return: skip (no inventory or login failed)");
      } else {
        let idx = 0;
        const res = await runScenario(
          "take_return",
          () => {
            const item = usableTakeItems[idx++ % usableTakeItems.length];
            return sendTakeReturn(token, [item]);
          },
          concurrency,
          DURATION_SEC
        );
        console.log(res);
      }
    }

    if (SCENARIOS.includes("transfer")) {
      if (!token || !transferState || !transferState.centerIds || transferState.centerIds.length < 2) {
        console.log("transfer: skip (no center inventory or not enough centers)");
      } else {
        const res = await runScenario(
          "transfer",
          async () => {
            let candidate = pickTransferCandidate(transferState);
            if (!candidate) {
              try {
                inventory = await getInventory(token);
                usableInStockItems = inventory.filter((i) => i && i.rfid && i.cabinetID && i.status === "inStock" && !isReservedPressureItem(i));
                transferState = buildTransferState(usableInStockItems, centers);
              } catch (e) {}
              candidate = pickTransferCandidate(transferState);
            }
            if (!candidate) {
              return { status: 200, body: { status: 200, message: "skip" } };
            }
            const resp = await sendTransfer(token, candidate.toId, [candidate.rfid]);
            if (resp && resp.body && resp.body.status === 200) {
              commitTransferCandidate(transferState, candidate);
            } else if (isBusyResponse(resp)) {
              restoreTransferCandidate(transferState, candidate);
            }
            return resp;
          },
          Math.max(1, Math.floor(concurrency / 2)),
          DURATION_SEC
        );
        console.log(res);
      }
    }

    if (SCENARIOS.includes("inventory_task")) {
      if (!token || rooms.length === 0) {
        console.log("inventory_task: skip (no active locations)");
      } else {
        if (CLEAN_INVENTORY_TASKS) {
          await cleanupInventoryTasks(token);
        }
        const roomIds = rooms.slice(0, 1).map((r) => r.id);
        const res = await runScenario(
          "inventory_task",
          async () => {
            const createRes = await createInventoryTask(token, roomIds);
            if (!createRes.body || createRes.body.status !== 200) return createRes;
            const taskId = createRes.body.data && createRes.body.data.taskId;
            if (!taskId) return createRes;
            return cancelInventoryTask(token, taskId);
          },
          1,
          Math.max(10, Math.floor(DURATION_SEC / 2))
        );
        console.log(res);
      }
    }

    if (SCENARIOS.includes("inventory_scan")) {
      if (!token || rooms.length === 0) {
        console.log("inventory_scan: skip (no active rooms)");
      } else {
        if (CLEAN_INVENTORY_TASKS) {
          await cleanupInventoryTasks(token);
        }
        const roomIds = [rooms[0].id];
        const res = await runScenario(
          "inventory_scan",
          async () => {
            const createRes = await createInventoryTask(token, roomIds);
            if (!createRes.body || createRes.body.status !== 200) return createRes;
            const taskId = createRes.body.data && createRes.body.data.taskId;
            if (!taskId) return createRes;
            const startRes = await startInventoryTask(token, taskId);
            if (!startRes.body || startRes.body.status !== 200) return startRes;
            const scanItems = inventory.filter((x) => String(x.current_location_id || "") === String(roomIds[0]));
            const rfids = (scanItems.length > 0 ? scanItems : inventory).slice(0, 20).map((x) => x.rfid).filter(Boolean);
            if (rfids.length > 0) await submitScanBatch(token, taskId, rfids);
            const reviewRes = await toReviewTask(token, taskId);
            if (!reviewRes.body || reviewRes.body.status !== 200) {
              await cancelInventoryTask(token, taskId);
              return reviewRes;
            }
            const closeRes = await closeTask(token, taskId);
            if (!closeRes.body || closeRes.body.status !== 200) {
              await cancelInventoryTask(token, taskId);
            }
            return closeRes;
          },
          1,
          Math.max(10, Math.floor(DURATION_SEC / 2))
        );
        console.log(res);
      }
    }

    if (SCENARIOS.includes("return_order")) {
      if (!token) {
        console.log("return_order: skip (login failed)");
      } else {
        const res = await runScenario(
          "return_order",
          async () => {
            if (testPool.length < 1 && center) {
              await seedInboundOnce(center.id, 5, RETURN_CODE_PREFIX, "pressure_return");
              inventory = await getInventory(token);
              refreshTestPool();
            }
            if (testPool.length === 0) {
              return { status: 200, body: { status: 200, message: "skip" } };
            }
            const item = testPool.shift();
            return sendReturnOrder(token, [item], center ? center.id : null);
          },
          Math.max(1, Math.floor(concurrency / 2)),
          DURATION_SEC
        );
        console.log(res);
      }
    }

    if (SCENARIOS.includes("tx_nested")) {
      const total = Math.max(5, concurrency * 2);
      const batch = [];
      for (let i = 0; i < total; i++) batch.push(runNestedTxOnce());
      try {
        await Promise.all(batch);
        console.log({ name: "tx_nested", total, ok: total, fail: 0 });
      } catch (e) {
        console.log({ name: "tx_nested", total, ok: 0, fail: total, err: e.message });
      }
    }

    if (SCENARIOS.includes("login_flush")) {
      const total = Math.max(2, Math.floor(concurrency / 2));
      const batch = [];
      for (let i = 0; i < total; i++) batch.push(flushLoginQueueOnce());
      try {
        await Promise.all(batch);
        console.log({ name: "login_flush", total, ok: total, fail: 0 });
      } catch (e) {
        console.log({ name: "login_flush", total, ok: 0, fail: total, err: e.message });
      }
    }
  }

  // metric summary
  try {
    const content = await loadLogContent();
    const { metrics } = parseMetricLines(content);
    const waitMs = metrics.lock_wait.map((m) => Number(m.waited_ms || 0)).filter((n) => Number.isFinite(n));
    const holdMs = metrics.lock_hold.map((m) => Number(m.hold_ms || 0)).filter((n) => Number.isFinite(n));
    const txMs = metrics.tx.map((m) => Number(m.tx_ms || 0)).filter((n) => Number.isFinite(n));

    console.log("\n=== DB_METRIC summary ===");
    console.log("lock_wait:", summarize(waitMs));
    console.log("lock_hold:", summarize(holdMs));
    console.log("tx:", summarize(txMs));
    console.log("lock_skip:", { count: metrics.lock_skip.length });
  } catch (e) {
    console.log("metric summary failed:", e.message);
  }
}

main().catch((e) => {
  console.error("pressure test failed:", e.message);
  process.exit(1);
});
