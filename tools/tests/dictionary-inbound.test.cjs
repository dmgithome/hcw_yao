const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const { DatabaseSync } = require("node:sqlite");

const root = path.resolve(__dirname, "../..");
const db = new DatabaseSync(":memory:");
db.exec(`
CREATE TABLE AllConsumablesDictionary (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spsId INTEGER NOT NULL,
  name VARCHAR(255) NOT NULL,
  subCode VARCHAR(255) NOT NULL UNIQUE,
  spmId INTEGER NOT NULL,
  mainCode VARCHAR(255) NULL,
  specifiacation VARCHAR(255) NOT NULL,
  brand VARCHAR(255) NOT NULL,
  manufacturer VARCHAR(255) NOT NULL,
  unit VARCHAR(255) NOT NULL,
  sellPkgSpec VARCHAR(255) NOT NULL,
  sellPkgUnit VARCHAR(255) NOT NULL,
  sellPkgUnitNum INTEGER NOT NULL,
  salePrice DECIMAL(10,2) NULL,
  biddingPrice DECIMAL(10,2) NULL,
  isImport INTEGER NULL DEFAULT 0,
  dictionaryStatus TEXT NOT NULL DEFAULT 'enable',
  participateInventory BOOLEAN NOT NULL DEFAULT 1,
  deleted_at TIMESTAMP NULL,
  created_at TIMESTAMP NULL,
  updated_at TIMESTAMP NULL,
  __restore_data TEXT NULL
);
CREATE TABLE SmartCabinetBinding (id INTEGER PRIMARY KEY, rpId TEXT, groupType INTEGER);
INSERT INTO SmartCabinetBinding(id, rpId, groupType) VALUES (2, '84', 2);
CREATE TABLE pendingInboundOrder (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  orderNo TEXT,
  rfid TEXT,
  code TEXT,
  unit TEXT,
  type TEXT,
  deleted_at TEXT
);
`);

class MockQuery {
  Get({ sql: { stmt, args = [] } }) {
    return db.prepare(stmt).all(...args);
  }
  Run({ sql: { stmt, args = [] } }) {
    return db.prepare(stmt).run(...args);
  }
}

let mockSpdDictResp = { code: 200, data: { resultSuccess: true, resultCode: 200, resultOBJ: [] } };
let mockSpdQueryStock = () => ({ status: 200, data: { items: [] } });
const logs = [];
const sandboxBase = {
  Query: MockQuery,
  log: {
    Info: (...a) => logs.push(["I", ...a]),
    Warn: (...a) => logs.push(["W", ...a]),
    Error: (...a) => logs.push(["E", ...a]),
  },
  console,
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  JSON,
  RegExp,
  Error,
  encodeURIComponent,
};

const allCtx = vm.createContext({ ...sandboxBase });
allCtx.Process = (name, ...args) => {
  if (name === "scripts.return.Success") return { status: 200, data: args[0], message: args[1] || "ok" };
  if (name === "scripts.return.Error") return { status: args[1], data: args[0], message: args[2] };
  if (name === "scripts.hv3.interface.getSpdUrlByName") return [true, "http://spd/listGoods"];
  if (name === "scripts.hv3.spd.utils.claimJob") return "lock1";
  if (name === "scripts.hv3.spd.utils.ownsJob") return true;
  if (name === "scripts.hv3.spd.utils.finishJob") return true;
  if (name === "scripts.hv3.utils.time.testCurrentTimeInTimezone") return "2026-12-17 12:40:00";
  if (name === "http.get") return mockSpdDictResp;
  if (name === "models.hv3.dictionary.all.Get") {
    const wheres = (args[0] && args[0].wheres) || [];
    const inWhere = wheres.find((w) => w.column === "subCode" && w.op === "in");
    if (!inWhere || !inWhere.value.length) return [];
    return db
      .prepare("SELECT * FROM AllConsumablesDictionary WHERE deleted_at IS NULL AND subCode IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(inWhere.value));
  }
  throw new Error("Unexpected Process in all.js: " + name);
};
vm.runInContext(fs.readFileSync(path.join(root, "scripts/hv3/dictionary/all.js"), "utf8"), allCtx);

const inboundCtx = vm.createContext({ ...sandboxBase });
inboundCtx.Process = (name, ...args) => {
  if (name === "scripts.hv3.dictionary.all.lookupEntries") return allCtx.lookupEntries(...args);
  if (name === "scripts.hv3.dictionary.all.ensureSpdFallbackEntries") return allCtx.ensureSpdFallbackEntries(...args);
  if (name === "scripts.hv3.spd.spd.queryStock") return mockSpdQueryStock(...args);
  throw new Error("Unexpected Process in inbound.js: " + name);
};
vm.runInContext(fs.readFileSync(path.join(root, "scripts/hv3/stock/inbound.js"), "utf8"), inboundCtx);

// 1. 增量同步空数组返回 200（字典无变化），不再误报 503
mockSpdDictResp = { code: 200, data: { resultSuccess: true, resultCode: 200, resultOBJ: [] } };
const r1 = allCtx.syncGoodsFromSpd("2026-12-17 10:00:00", "tolerant");
assert.strictEqual(r1.status, 200, "Incremental empty should be 200, got " + JSON.stringify(r1));

// 全量同步空数组仍应保护返回 503
const r1Full = allCtx.syncGoodsFromSpd(null, "tolerant");
assert.strictEqual(r1Full.status, 503, "Full empty should stay 503");

// 2. 入库缺码 -> 院内码实时查 SPD -> 自动建档并回填本地 dictionaryID >= 1
mockSpdQueryStock = () => ({
  status: 200,
  data: {
    items: [
      {
        rfid: "202612171102150001",
        code: "03815-0001",
        name: "可吸收性外科倒刺缝合线",
        spec: "VLOCM0014",
        unit: "根",
        manufacturer: "柯惠有限责任公司",
        brand: "",
        spsId: 1428248,
        price: "254.89",
        num: 1,
      },
    ],
  },
});
const enriched = inboundCtx.enrichInboundItemsWithDictAndSpd(
  [{ rfid: "202612171102150001", code: "03815-0001", name: "可吸收性外科倒刺缝合线", quantity: 1 }],
  2
);
assert.strictEqual(enriched.length, 1);
assert.ok(enriched[0].dictionaryID >= 1, "Expected auto-created local dictionaryID >= 1");
const autoId = enriched[0].dictionaryID;
assert.strictEqual(inboundCtx.unresolvedDictionary(enriched), null, "unresolvedDictionary should pass");

// 3. tolerant 定时同步自动补齐占位字段且保留本地 id，同时隔离异常行
mockSpdDictResp = {
  code: 200,
  data: {
    resultSuccess: true,
    resultCode: 200,
    resultOBJ: [
      {
        subCode: "03815-0001",
        spsId: 1428248,
        spmId: 137247,
        name: "可吸收性外科倒刺缝合线",
        specifiacation: "VLOCM0014",
        manufacturer: "柯惠有限责任公司",
        unit: "根",
        sellPkgSpec: "12根/根",
        sellPkgUnit: "根",
        sellPkgUnitNum: 12.0,
      },
      {
        subCode: "BAD-NO-SPEC",
        spsId: 999999,
        spmId: 88888,
        name: "缺规格",
        specifiacation: "",
        manufacturer: "某厂",
        unit: "个",
        sellPkgSpec: "1/个",
        sellPkgUnit: "个",
        sellPkgUnitNum: 1,
      },
    ],
  },
};
const r3 = allCtx.syncGoodsFromSpd(null, "tolerant");
assert.strictEqual(r3.status, 207, "Tolerant sync with 1 bad row should return 207");
assert.strictEqual(r3.data.updated, 1);
assert.strictEqual(r3.data.failed, 1);
const rowAfter = db.prepare("SELECT * FROM AllConsumablesDictionary WHERE subCode=?").get("03815-0001");
assert.strictEqual(rowAfter.id, autoId, "Local dictionary ID must stay unchanged");
assert.strictEqual(rowAfter.spmId, 137247, "spmId should be backfilled");
assert.strictEqual(rowAfter.sellPkgUnitNum, 12, "sellPkgUnitNum should be integer 12");

// 4. 再次运行 tolerant 同步：合规项无变化但仍有 1 条历史坏数据 -> 返回 207 而非 409
const r4 = allCtx.syncGoodsFromSpd(null, "tolerant");
assert.strictEqual(r4.status, 207, "Repeated tolerant sync with only bad rows should return 207");

// 5. 验证定时调度 120 分钟间隔逻辑
let cursor = "";
const syncCalls = [];
const schedCtx = vm.createContext({ ...sandboxBase });
schedCtx.Process = (name, ...args) => {
  if (name === "models.hv3.setting.system.Get") {
    return [{ dictionaryTime: "02:00", dictionaryInterval: 120 }];
  }
  if (name === "models.hv3.setting.sysconfig.Get") {
    return cursor ? [{ id: 2, name: "lastupdatedirectorydate", value: cursor }] : [{ id: 2, name: "lastupdatedirectorydate", value: "" }];
  }
  if (name === "models.hv3.setting.sysconfig.save") {
    cursor = args[0].value;
    return 2;
  }
  if (name === "scripts.hv3.utils.time.testCurrentTimeInTimezone") {
    return schedCtx.formatDateLocal(new Date());
  }
  if (name === "scripts.hv3.dictionary.all.syncGoodsFromSpd") {
    syncCalls.push(args);
    return { status: 207, message: "ok" };
  }
  throw new Error("Unexpected Process in updateDictionary.js: " + name);
};
vm.runInContext(fs.readFileSync(path.join(root, "scripts/hv3/schedules/updateDictionary.js"), "utf8"), schedCtx);

// 首次游标为空 -> 触发全量 tolerant 并写入游标
schedCtx.update();
assert.strictEqual(syncCalls.length, 1);
assert.deepStrictEqual(syncCalls[0], [null, "tolerant"]);
assert.ok(cursor.length === 19, "Cursor should be saved");

// 立刻再次执行（未满 120 分钟）-> 不应触发
schedCtx.update();
assert.strictEqual(syncCalls.length, 1, "Should not trigger before 120 minutes");

// 模拟 121 分钟前 -> 应触发增量 tolerant（带 5 分钟回看）
cursor = schedCtx.formatDateLocal(new Date(Date.now() - 121 * 60000));
schedCtx.update();
assert.strictEqual(syncCalls.length, 2, "Should trigger incremental after 120 minutes");
assert.strictEqual(syncCalls[1][1], "tolerant");
assert.ok(typeof syncCalls[1][0] === "string" && syncCalls[1][0].length === 19);

// 6. 有单入库时，计量单位以 SPD 待办单(pendingInboundOrder.unit)为准，覆盖本地字典差异单位
db.prepare(`
  INSERT INTO AllConsumablesDictionary
  (spsId,spmId,name,subCode,specifiacation,brand,manufacturer,unit,sellPkgSpec,sellPkgUnit,sellPkgUnitNum,isImport,dictionaryStatus,participateInventory)
  VALUES (2001,1001,'一次性皮肤缝合器','00152-0001','JBW/F-AC','金柏威','金柏威','条','20条/盒','条',20,0,'enable',1)
`).run();
db.prepare(`
  INSERT INTO pendingInboundOrder(orderNo,rfid,code,unit,type,deleted_at)
  VALUES ('SHRK2026121800002','202612180829320001','00152-0001','片','pending',NULL),
         ('SHRK2026121800002','202612180829320002','00152-0001','片','pending',NULL),
         ('SHRK2026121800002','202612180829320002','00152-0001','片','pending',NULL)
`).run();
const dictItems = inboundCtx.enrichInboundItemsWithDictAndSpd(
  [
    { rfid: "202612180829320001", code: "00152-0001", orderNo: "SHRK2026121800002", quantity: 1 },
    { rfid: "202612180829320002", code: "00152-0001", orderNo: "SHRK2026121800002", quantity: 1 },
    { rfid: "202612180829320001", code: "00152-0001", orderNo: "OTHER_ORDER", quantity: 1 },
  ],
  2
);
assert.strictEqual(dictItems[0].unit, "条", "Dictionary enrichment alone still produces dict unit");
const applied = inboundCtx.applySpdPendingUnits(dictItems);
assert.strictEqual(applied[0].unit, "片", "Unique matching pending row must override unit with SPD unit");
assert.strictEqual(applied[1].unit, "条", "Duplicate pending rows must not be overridden");
assert.strictEqual(applied[2].unit, "条", "Mismatched orderNo must not be overridden");

console.log("ALL_YAO_UNIT_TESTS_PASSED", { autoId, syncCallsCount: syncCalls.length });
