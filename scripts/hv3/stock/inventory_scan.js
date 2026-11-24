// 一个扫描批次对应一次 INSERT。触发器与批次写入共享数据库事务及任务行锁。
const scanTrigger = "inventory_apply_scan_v1";

function scanDialect(driver) {
  if (/sqlite/i.test(driver)) return "sqlite";
  if (/mysql/i.test(driver)) return "mysql";
  if (/postgres/i.test(driver)) return "postgres";
  throw new Error("不支持的盘点数据库类型：" + driver);
}

function triggerCatalog(db) {
  if (db === "sqlite") return "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='inventory_scan_batch' AND name=?";
  if (db === "mysql") return "SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table='inventory_scan_batch' AND trigger_name=?";
  return "SELECT tgname FROM pg_trigger WHERE tgrelid='inventory_scan_batch'::regclass AND NOT tgisinternal AND tgname=$1";
}

function triggerStatements(db) {
  const quote = db === "mysql" ? String.fromCharCode(96) : '"';
  const col = name => quote + name + quote;
  const task = col("taskId"), snap = col("snapshotStatus"), scan = col("scanStatus"), check = col("checkStatus");
  const plan = col("plannedCount"), first = col("firstScannedAt"), last = col("lastScannedAt");
  const stamp = "NEW." + col("submittedAt"), tags = "NEW." + col("rfidList");
  const sameTask = task + "=NEW." + task + " AND deleted_at IS NULL";
  let inputs, lock;
  if (db === "sqlite") {
    inputs = `SELECT DISTINCT value AS rfid FROM json_each(${tags})`;
    lock = `SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM inventory_task WHERE ${sameTask} AND status='running')
            THEN RAISE(ABORT, 'inventory task is not running') END;`;
  } else if (db === "mysql") {
    inputs = `SELECT DISTINCT rfid FROM JSON_TABLE(${tags}, '$[*]' COLUMNS (rfid VARCHAR(255) PATH '$')) tags`;
    lock = `DECLARE locked_id BIGINT DEFAULT NULL;
            SELECT id INTO locked_id FROM inventory_task WHERE ${sameTask} AND status='running' FOR UPDATE;
            IF locked_id IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='inventory task is not running'; END IF;`;
  } else {
    inputs = `SELECT DISTINCT rfid FROM jsonb_array_elements_text(${tags}::jsonb) AS tags(rfid)`;
    lock = `PERFORM id FROM inventory_task WHERE ${sameTask} AND status='running' FOR UPDATE;
            IF NOT FOUND THEN RAISE EXCEPTION 'inventory task is not running'; END IF;`;
  }

  const count = condition => `(SELECT COUNT(*) FROM inventory_task_detail WHERE ${sameTask} AND ${condition})`;
  const planned = `CASE WHEN ${plan}>0 THEN ${plan} ELSE ${count(snap + " IS NOT NULL")} END`;
  const normal = count(`${snap} IS NOT NULL AND ${check}='normal'`);
  const updateScans = (status, snapshotCondition) => `UPDATE inventory_task_detail SET ${scan}='scanned', ${check}='${status}',
      ${first}=COALESCE(${first}, ${stamp}), ${last}=${stamp}, updated_at=${stamp}
      WHERE ${sameTask} AND ${snap} IS ${snapshotCondition} AND rfid IN (${inputs});`;
  const body = `${lock}
    ${updateScans("normal", "NOT NULL")}
    ${updateScans("overData", "NULL")}
    INSERT INTO inventory_task_detail (${task}, rfid, name, ${snap}, ${scan}, ${check}, ${first}, ${last}, created_at, updated_at)
      SELECT NEW.${task}, tags.rfid, '', NULL, 'scanned', 'overData', ${stamp}, ${stamp}, ${stamp}, ${stamp}
      FROM (${inputs}) tags WHERE NOT EXISTS
        (SELECT 1 FROM inventory_task_detail d WHERE d.${task}=NEW.${task} AND d.rfid=tags.rfid AND d.deleted_at IS NULL);
    UPDATE inventory_task SET ${plan}=${planned}, ${col("scannedCount")}=${count(scan + "='scanned'")},
      ${col("normalCount")}=${normal}, ${col("surplusCount")}=${count(snap + " IS NULL AND " + check + "='overData'")},
      ${col("missingCount")}=CASE WHEN ${planned}>${normal} THEN ${planned}-${normal} ELSE 0 END, updated_at=${stamp}
      WHERE ${sameTask};`;
  const event = " AFTER INSERT ON inventory_scan_batch FOR EACH ROW ";
  if (db === "postgres") return [
    `CREATE OR REPLACE FUNCTION inventory_apply_scan_batch_v1() RETURNS trigger LANGUAGE plpgsql AS $scan$
     BEGIN ${body} RETURN NEW; END; $scan$`,
    `CREATE TRIGGER ${scanTrigger}${event}EXECUTE FUNCTION inventory_apply_scan_batch_v1()`
  ];
  return [`CREATE TRIGGER ${scanTrigger}${event}BEGIN ${body} END`];
}

function ensureInstalled() {
  const db = scanDialect(Process("utils.env.Get", "YAO_DB_DRIVER"));
  const query = new Query("default");
  const installed = () => query.Get({sql: {stmt: triggerCatalog(db), args: [scanTrigger]}}).length > 0;
  if (installed()) return;
  try {
    triggerStatements(db).forEach(stmt => query.Run({sql: {stmt}}));
  } catch (error) {
    // 多实例同时升级时，另一实例可能已经完成同版本触发器的安装。
    if (!installed()) throw error;
  }
}
