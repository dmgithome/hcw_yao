const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const script = fs.readFileSync(path.join(__dirname, '../../scripts/hv3/stock/inventory_scan.js'), 'utf8');
  const scope = {};
  vm.runInNewContext(script, scope);
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE inventory_task(id INTEGER PRIMARY KEY,taskId TEXT,status TEXT,plannedCount INTEGER,
      normalCount INTEGER,scannedCount INTEGER,surplusCount INTEGER,missingCount INTEGER,updated_at TEXT,deleted_at TEXT);
    CREATE TABLE inventory_task_detail(taskId TEXT,rfid TEXT,name TEXT,snapshotStatus TEXT,scanStatus TEXT,checkStatus TEXT,
      firstScannedAt TEXT,lastScannedAt TEXT,created_at TEXT,updated_at TEXT,deleted_at TEXT);
    CREATE TABLE inventory_scan_batch(taskId TEXT,rfidList TEXT,submittedAt TEXT);
    INSERT INTO inventory_task(id,taskId,status,plannedCount) VALUES(1,'T','running',2);
    INSERT INTO inventory_task_detail(taskId,rfid,name,snapshotStatus) VALUES('T','A','','inStock'),('T','B','','taken');`);
  for (const stmt of scope.triggerStatements('sqlite')) db.exec(stmt);
  const scan = (tags, stamp) => db.prepare("INSERT INTO inventory_scan_batch VALUES('T',?,?)").run(JSON.stringify(tags),stamp);
  return {db,scan};
}

test('重复扫描保持快照分类、首次扫描时间和任务统计', () => {
  const {db,scan} = setup();
  try {
    scan(['A','X','X'], '2026-01-01'); scan(['A','X'], '2026-01-02');
    const row = db.prepare("SELECT * FROM inventory_task_detail WHERE rfid='X'").get();
    assert.equal(row.checkStatus,'overData');
    assert.equal(row.firstScannedAt,'2026-01-01');
    assert.equal(row.lastScannedAt,'2026-01-02');
    const task = db.prepare('SELECT * FROM inventory_task').get();
    assert.deepEqual([task.scannedCount,task.normalCount,task.surplusCount,task.missingCount],[2,1,1,1]);
  } finally { db.close(); }
});

test('明细写入失败时整批回滚，原标签可以重试', () => {
  const {db,scan} = setup();
  try {
    db.exec("CREATE TRIGGER reject_scan BEFORE INSERT ON inventory_task_detail WHEN NEW.rfid='X' BEGIN SELECT RAISE(ABORT,'test'); END");
    assert.throws(() => scan(['B','X'],'2026-01-01'));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_scan_batch').get().n,0);
    assert.equal(db.prepare("SELECT firstScannedAt FROM inventory_task_detail WHERE rfid='B'").get().firstScannedAt,null);
    db.exec('DROP TRIGGER reject_scan');
    scan(['B','X'],'2026-01-02');
    assert.equal(db.prepare('SELECT scannedCount FROM inventory_task').get().scannedCount,2);
    db.exec("UPDATE inventory_task SET status='closed'");
    assert.throws(() => scan(['Y'],'2026-01-03'));
  } finally { db.close(); }
});
