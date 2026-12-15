-- Apply once after legacy.sql. Stop writers and retain existing receipts on downgrade.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS `pda_checkout_receipt` (
`id` INTEGER PRIMARY KEY  AUTOINCREMENT,
`request_key` VARCHAR(64) NOT NULL,
`record_id` BIGINT NOT NULL,
`detail_ids` TEXT NOT NULL,
`created_at` TIMESTAMP(0) NULL,
`updated_at` TIMESTAMP(0) NULL
);
CREATE TABLE IF NOT EXISTS `pda_operation` (
`id` INTEGER PRIMARY KEY  AUTOINCREMENT,
`request_key` VARCHAR(64) NOT NULL,
`kind` VARCHAR(20) NOT NULL,
`request_body` TEXT NOT NULL,
`changes` TEXT NOT NULL,
`receipt` TEXT NOT NULL,
`created_at` TIMESTAMP(0) NULL,
`updated_at` TIMESTAMP(0) NULL
);
CREATE INDEX IF NOT EXISTS `pda_checkout_receipt_created_at_index` ON `pda_checkout_receipt` (`created_at`);
CREATE UNIQUE INDEX IF NOT EXISTS `pda_checkout_receipt_request_key_unique` ON `pda_checkout_receipt` (`request_key`);
CREATE INDEX IF NOT EXISTS `pda_checkout_receipt_updated_at_index` ON `pda_checkout_receipt` (`updated_at`);
CREATE INDEX IF NOT EXISTS `pda_operation_created_at_index` ON `pda_operation` (`created_at`);
CREATE UNIQUE INDEX IF NOT EXISTS `pda_operation_request_key_unique` ON `pda_operation` (`request_key`);
CREATE INDEX IF NOT EXISTS `pda_operation_updated_at_index` ON `pda_operation` (`updated_at`);
CREATE TRIGGER inventory_apply_scan_v1 AFTER INSERT ON inventory_scan_batch FOR EACH ROW BEGIN SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM inventory_task WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND status='running')
            THEN RAISE(ABORT, 'inventory task is not running') END;
    UPDATE inventory_task_detail SET "scanStatus"='scanned', "checkStatus"='normal',
      "firstScannedAt"=COALESCE("firstScannedAt", NEW."submittedAt"), "lastScannedAt"=NEW."submittedAt", updated_at=NEW."submittedAt"
      WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL AND rfid IN (SELECT DISTINCT value AS rfid FROM json_each(NEW."rfidList"));
    UPDATE inventory_task_detail SET "scanStatus"='scanned', "checkStatus"='overData',
      "firstScannedAt"=COALESCE("firstScannedAt", NEW."submittedAt"), "lastScannedAt"=NEW."submittedAt", updated_at=NEW."submittedAt"
      WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NULL AND rfid IN (SELECT DISTINCT value AS rfid FROM json_each(NEW."rfidList"));
    INSERT INTO inventory_task_detail ("taskId", rfid, name, "snapshotStatus", "scanStatus", "checkStatus", "firstScannedAt", "lastScannedAt", created_at, updated_at)
      SELECT NEW."taskId", tags.rfid, '', NULL, 'scanned', 'overData', NEW."submittedAt", NEW."submittedAt", NEW."submittedAt", NEW."submittedAt"
      FROM (SELECT DISTINCT value AS rfid FROM json_each(NEW."rfidList")) tags WHERE NOT EXISTS
        (SELECT 1 FROM inventory_task_detail d WHERE d."taskId"=NEW."taskId" AND d.rfid=tags.rfid AND d.deleted_at IS NULL);
    UPDATE inventory_task SET "plannedCount"=CASE WHEN "plannedCount">0 THEN "plannedCount" ELSE (SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL) END, "scannedCount"=(SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "scanStatus"='scanned'),
      "normalCount"=(SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL AND "checkStatus"='normal'), "surplusCount"=(SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NULL AND "checkStatus"='overData'),
      "missingCount"=CASE WHEN CASE WHEN "plannedCount">0 THEN "plannedCount" ELSE (SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL) END>(SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL AND "checkStatus"='normal') THEN CASE WHEN "plannedCount">0 THEN "plannedCount" ELSE (SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL) END-(SELECT COUNT(*) FROM inventory_task_detail WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL AND "snapshotStatus" IS NOT NULL AND "checkStatus"='normal') ELSE 0 END, updated_at=NEW."submittedAt"
      WHERE "taskId"=NEW."taskId" AND deleted_at IS NULL; END;

-- One receipt INSERT dispatches into the very same views used by unnumbered clients.
-- A failure in any detail, stock change or movement rolls back the receipt as well.
CREATE TRIGGER pda_apply_site_v1 AFTER INSERT ON pda_operation
WHEN json_extract(NEW.receipt,'$.status') IN (200,207)
BEGIN
  SELECT RAISE(ABORT,'invalid receipt') WHERE NEW.kind NOT IN ('checkout','inbound','transfer')
    OR json_extract(NEW.receipt,'$.request_id') IS NOT NEW.request_key;

  SELECT RAISE(ABORT,'incomplete inbound receipt') WHERE NEW.kind='inbound' AND
    coalesce(json_array_length(NEW.changes,'$.doc.items'),0) IS NOT json_array_length(NEW.receipt,'$.data.accepted');
  INSERT INTO legacy_inbound(doc,actor,loc,mode,stamp)
    SELECT json_extract(NEW.changes,'$.doc'),CAST(json_extract(NEW.request_body,'$.userID') AS INTEGER),
      CAST(json_extract(NEW.request_body,'$.target_location_id') AS INTEGER),json_extract(NEW.request_body,'$.type'),
      json_extract(NEW.changes,'$.submittedAt')
    WHERE NEW.kind='inbound' AND json_array_length(NEW.changes,'$.doc.items')>0;

  SELECT RAISE(ABORT,'incomplete transfer receipt') WHERE NEW.kind='transfer' AND
    (coalesce(json_array_length(NEW.changes,'$.docs'),0)=0 OR
     json_array_length(NEW.changes,'$.docs') IS NOT json_extract(NEW.receipt,'$.data.order_count'));
  INSERT INTO legacy_transfer(doc,dest,actor,device,reason,stamp)
    SELECT value,CAST(json_extract(NEW.request_body,'$.to_location_id') AS INTEGER),
      CAST(json_extract(NEW.request_body,'$.operator_id') AS INTEGER),json_extract(NEW.request_body,'$.device_id'),
      coalesce(json_extract(NEW.request_body,'$.reason'),''),json_extract(NEW.changes,'$.submittedAt')
    FROM json_each(NEW.changes,'$.docs') WHERE NEW.kind='transfer';

  SELECT RAISE(ABORT,'incomplete checkout receipt') WHERE NEW.kind='checkout' AND
    coalesce(json_array_length(NEW.changes,'$.batch'),0)<>
      coalesce(json_extract(NEW.receipt,'$.data.takeCount'),0)+coalesce(json_extract(NEW.receipt,'$.data.returnCount'),0);
  INSERT INTO legacy_door(batch,actor,cab,opened,closed,room,stamp,receipt)
    SELECT json_extract(NEW.changes,'$.batch'),json_extract(value,'$.operatorId'),json_extract(value,'$.cabinetID'),
      json_extract(value,'$.openDoorTime'),json_extract(value,'$.closeDoorTime'),
      nullif(CAST(json_extract(NEW.request_body,'$.operationroomId') AS INTEGER),0),
      json_extract(NEW.changes,'$.submittedAt'),'legacy-door-pda-'||NEW.request_key
    FROM json_each(NEW.changes,'$.checkoutHeaders') WHERE NEW.kind='checkout';
  INSERT INTO pda_checkout_receipt(request_key,record_id,detail_ids,created_at,updated_at)
    SELECT NEW.request_key,h.id,json_group_object(d.rfid,d.id),h.created_at,h.created_at
    FROM TakeAndReturnLog h JOIN TakeAndReturnLogDetail d ON d.operationRecordId=h.id
    WHERE NEW.kind='checkout' AND h.field1 GLOB 'legacy-door-*' AND h.field1='legacy-door-pda-'||NEW.request_key
    GROUP BY h.id HAVING count(*)=json_array_length(NEW.changes,'$.batch');
  SELECT RAISE(ABORT,'missing checkout identifiers') WHERE NEW.kind='checkout'
    AND json_array_length(NEW.changes,'$.batch')>0 AND changes()<>1;

  INSERT INTO overtakeWarning(name,code,spec,brand,manufacturer,unit,rfid,batch,userName,userID,
                              overtakeType,takeReturnType,cabinetID,created_at)
    SELECT json_extract(value,'$.name'),json_extract(value,'$.code'),json_extract(value,'$.spec'),
      json_extract(value,'$.brand'),json_extract(value,'$.manufacturer'),json_extract(value,'$.unit'),
      json_extract(value,'$.rfid'),json_extract(value,'$.batch'),json_extract(value,'$.userName'),
      json_extract(value,'$.userID'),json_extract(value,'$.overtakeType'),json_extract(value,'$.takeReturnType'),
      json_extract(value,'$.cabinetID'),json_extract(NEW.changes,'$.submittedAt')
    FROM json_each(NEW.changes,'$.warnings') WHERE NEW.kind='checkout';
END;
COMMIT;
