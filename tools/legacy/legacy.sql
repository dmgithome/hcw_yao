-- For offline rehearsal on the Yao-only schema. No implicit migrations in request handlers.
BEGIN IMMEDIATE;
CREATE INDEX legacy_event_tag_time ON consumableLog(rfid,creat_time,type);
CREATE INDEX legacy_event_time ON consumableLog(creat_time);
CREATE INDEX legacy_door_time ON TakeAndReturnLog(operatorId,cabinetID,openDoorTime,closeDoorTime);
CREATE INDEX legacy_order_number ON inboundAndReturnOrder(orderNo);

-- Durable source evidence is intentionally retained on rollback.
CREATE TABLE IF NOT EXISTS legacy_spd_inbox(
  kind TEXT NOT NULL,order_no TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,body TEXT NOT NULL,
  UNIQUE(kind,order_no,at,reason,body));
CREATE VIEW legacy_return_tags AS
  SELECT id,orderNo,type,CASE json_type(rfids) WHEN 'array' THEN rfids
      WHEN 'text' THEN json_extract(rfids,'$') END AS tags FROM returnOrder;
CREATE VIEW legacy_source(kind,doc) AS SELECT NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_source INSTEAD OF INSERT ON legacy_source BEGIN
  SELECT RAISE(ABORT,'invalid source') WHERE NEW.kind NOT IN ('in','out') OR json_type(NEW.doc,'$.items') IS NOT 'array'
    OR NOT json_array_length(NEW.doc,'$.items') OR datetime(json_extract(NEW.doc,'$.at')) IS NULL;
  INSERT INTO legacy_spd_inbox(kind,order_no,at,reason,body)
    SELECT NEW.kind,json_extract(NEW.doc,'$.no'),json_extract(NEW.doc,'$.at'),reason,NEW.doc
    FROM (SELECT CASE
      WHEN json_extract(NEW.doc,'$.reason')<>'' THEN json_extract(NEW.doc,'$.reason')
      WHEN NEW.kind='in' AND EXISTS(
        SELECT 1 FROM json_each(NEW.doc,'$.items') j JOIN pendingInboundOrder p
        ON p.orderNo=json_extract(NEW.doc,'$.no') AND p.rfid=json_extract(j.value,'$.rfid')
        WHERE p.code IS NOT json_extract(j.value,'$.code') OR p.batch IS NOT json_extract(j.value,'$.batch')
          OR p.quantity IS NOT json_extract(j.value,'$.quantity') OR p.unit IS NOT json_extract(j.value,'$.unit')
          OR coalesce(p.rpCodeTo,'')<>coalesce(json_extract(j.value,'$.rpCodeTo'),'')
          OR substr(p.expiryDate,1,10)<>substr(json_extract(j.value,'$.expiryDate'),1,10)
          OR substr(p.productionDate,1,10)<>substr(json_extract(j.value,'$.productionDate'),1,10))
        THEN '待入库单与原记录冲突'
      WHEN NEW.kind='out' AND EXISTS(
        SELECT 1 FROM legacy_return_tags r WHERE orderNo=json_extract(NEW.doc,'$.no')
          AND (json_type(r.tags) IS NOT 'array' OR (r.type<>'pending' AND EXISTS(
          SELECT json_extract(value,'$.rfid') FROM json_each(NEW.doc,'$.items') EXCEPT SELECT value FROM json_each(r.tags)))))
        THEN '退库单格式异常或已完成后增加标签'
      WHEN NEW.kind='out' AND EXISTS(
        SELECT 1 FROM legacy_spd_inbox b,json_each(b.body,'$.items') a JOIN json_each(NEW.doc,'$.items') j
        ON json_extract(a.value,'$.rfid')=json_extract(j.value,'$.rfid')
        WHERE b.kind='out' AND b.order_no=json_extract(NEW.doc,'$.no') AND b.reason=''
        AND (json_extract(a.value,'$.quantity') IS NOT json_extract(j.value,'$.quantity')
          OR json_extract(a.value,'$.unit') IS NOT json_extract(j.value,'$.unit')
          OR json_extract(a.value,'$.code') IS NOT json_extract(j.value,'$.code')
          OR json_extract(a.value,'$.batch') IS NOT json_extract(j.value,'$.batch')))
        THEN '同一退库单的标签明细发生变化'
      WHEN EXISTS(SELECT 1 FROM legacy_spd_inbox WHERE kind=NEW.kind AND order_no=json_extract(NEW.doc,'$.no')
          AND reason<>'') THEN '原单有未核实明细'
      ELSE '' END AS reason)
    WHERE reason<>'' OR NEW.kind='out'
    ON CONFLICT DO NOTHING;
  SELECT RAISE(IGNORE) WHERE EXISTS(SELECT 1 FROM legacy_spd_inbox WHERE kind=NEW.kind
    AND order_no=json_extract(NEW.doc,'$.no') AND reason<>'');
  INSERT INTO pendingInboundOrder(orderNo,rfid,name,spec,batch,code,quantity,unit,productionDate,expiryDate,
        type,consumePermission,rpNameTo,rpCodeTo,created_at,updated_at)
    SELECT json_extract(NEW.doc,'$.no'),json_extract(j.value,'$.rfid'),json_extract(j.value,'$.name'),
      coalesce(json_extract(j.value,'$.spec'),''),json_extract(j.value,'$.batch'),json_extract(j.value,'$.code'),
      json_extract(j.value,'$.quantity'),json_extract(j.value,'$.unit'),json_extract(j.value,'$.productionDate'),
      json_extract(j.value,'$.expiryDate'),'pending',json_extract(j.value,'$.consumePermission'),
      json_extract(j.value,'$.rpNameTo'),json_extract(j.value,'$.rpCodeTo'),datetime('now','localtime'),datetime('now','localtime')
      FROM json_each(NEW.doc,'$.items') j WHERE NEW.kind='in' AND NOT EXISTS(
        SELECT 1 FROM pendingInboundOrder WHERE orderNo=json_extract(NEW.doc,'$.no') AND rfid=json_extract(j.value,'$.rfid'));
  -- Keep the site's nested JSON format so the old Yao model can read new return orders.
  INSERT INTO returnOrder(orderNo,rfids,type,created_at,updated_at)
    SELECT json_extract(NEW.doc,'$.no'),json_quote(CAST((SELECT json_group_array(json_extract(value,'$.rfid'))
      FROM json_each(NEW.doc,'$.items')) AS TEXT)||''),'pending',datetime('now','localtime'),datetime('now','localtime')
      WHERE NEW.kind='out' AND NOT EXISTS(SELECT 1 FROM returnOrder WHERE orderNo=json_extract(NEW.doc,'$.no'));
  UPDATE returnOrder SET rfids=json_quote((SELECT json_group_array(value) FROM (
     SELECT value FROM json_each((SELECT tags FROM legacy_return_tags WHERE id=returnOrder.id))
     UNION SELECT json_extract(value,'$.rfid') FROM json_each(NEW.doc,'$.items')))||''),updated_at=datetime('now','localtime')
    WHERE NEW.kind='out' AND orderNo=json_extract(NEW.doc,'$.no') AND type='pending' AND EXISTS(
      SELECT json_extract(value,'$.rfid') FROM json_each(NEW.doc,'$.items')
      EXCEPT SELECT value FROM json_each((SELECT tags FROM legacy_return_tags WHERE id=returnOrder.id)));
END;

-- A verified SPD line and actual eligible stock are required for each ordered return.
CREATE VIEW legacy_return_check AS
  SELECT r.id,r.orderNo,j.value AS tag,i.id AS inventory_id,i.number AS units,
    (SELECT json_extract(d.value,'$.quantity') FROM legacy_spd_inbox b,json_each(b.body,'$.items') d
        WHERE b.kind='out' AND b.order_no=r.orderNo AND b.reason='' AND json_extract(d.value,'$.rfid')=j.value LIMIT 1) AS requested,
    CASE WHEN EXISTS(SELECT 1 FROM legacy_spd_inbox b WHERE b.kind='out' AND b.order_no=r.orderNo AND b.reason<>'')
           THEN 'SPD 明细待核实'
      WHEN i.id IS NULL THEN '无当前库存'
      WHEN i.status NOT IN ('inStock','usedReturn') THEN '库存状态不允许退库'
      WHEN NOT EXISTS(SELECT 1 FROM legacy_spd_inbox b,json_each(b.body,'$.items') d
        WHERE b.kind='out' AND b.order_no=r.orderNo AND b.reason='' AND json_extract(d.value,'$.rfid')=j.value
        AND json_extract(d.value,'$.quantity')=i.number AND json_extract(d.value,'$.unit')=i.unit
        AND json_extract(d.value,'$.code')=i.code AND json_extract(d.value,'$.batch')=i.batch)
        THEN '缺少对应的 SPD 明细或件数、单位、编码、批次不符'
      ELSE '' END AS reason
    FROM legacy_return_tags r,json_each(r.tags) j LEFT JOIN inventory i ON i.rfid=j.value WHERE r.type='pending';

-- SQLite runs every row of one INSERT, including the trigger body, in one transaction.
-- No direct UPDATE of inventory is allowed before a movement passes all checks.
CREATE VIEW legacy_event(code,rfid,kind,at,existing_only) AS SELECT NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_event INSTEAD OF INSERT ON legacy_event BEGIN
  SELECT RAISE(ABORT,'invalid or ambiguous event')
    WHERE NEW.kind NOT IN (0,1) OR NEW.rfid='' OR NEW.at IS NULL OR datetime(NEW.at) IS NULL
       OR EXISTS(SELECT 1 FROM consumableLog WHERE rfid=NEW.rfid AND creat_time=NEW.at
                 AND (type<>NEW.kind OR code<>NEW.code));
  INSERT INTO consumableLog(code,rfid,type,creat_time,created_at,updated_at)
    SELECT NEW.code,NEW.rfid,NEW.kind,NEW.at,datetime('now','localtime'),datetime('now','localtime')
    WHERE NEW.existing_only=0 AND NOT EXISTS(
      SELECT 1 FROM consumableLog WHERE rfid=NEW.rfid AND creat_time=NEW.at AND type=NEW.kind);
  INSERT INTO stock_movement(rfid,operation_type,status_from,status_to,location_from_id,
                              location_to_id,log_source_id,created_at,updated_at)
    SELECT i.rfid,CASE NEW.kind WHEN 0 THEN 'Consume' ELSE 'ReturnUsed' END,i.status,
           CASE NEW.kind WHEN 0 THEN 'consumed' ELSE 'usedReturn' END,
           i.current_location_id,i.current_location_id,'consumable_log&'||c.id,NEW.at,NEW.at
    FROM inventory i JOIN consumableLog c ON c.rfid=i.rfid AND c.creat_time=NEW.at AND c.type=NEW.kind
    WHERE i.rfid=NEW.rfid AND i.code=NEW.code AND
          ((NEW.kind=0 AND i.status IN ('inStock','taken','usedReturn')) OR
           (NEW.kind=1 AND i.status='consumed'))
      AND NOT EXISTS(SELECT 1 FROM stock_movement m INDEXED BY stock_movement_rfid_index
        WHERE m.rfid=NEW.rfid AND (
          (m.operation_type IN ('Consume','ReturnUsed') AND m.created_at>=NEW.at)
          OR m.created_at>NEW.at
          OR m.log_source_id='consumable_log&tmp:'||NEW.rfid||'|'||NEW.at||'|'||NEW.kind
          OR m.log_source_id IN (SELECT 'consumable_log&'||id FROM consumableLog
              WHERE rfid=NEW.rfid AND creat_time=NEW.at AND type=NEW.kind)))
      AND NOT EXISTS(SELECT 1 FROM consumableLog l WHERE l.rfid=NEW.rfid AND l.creat_time>NEW.at)
    ORDER BY c.id LIMIT 1;
  UPDATE inventory SET status=CASE NEW.kind WHEN 0 THEN 'consumed' ELSE 'usedReturn' END,
    updated_at=datetime('now','localtime') WHERE rfid=NEW.rfid AND changes()=1;
END;

-- One submit covers the entire input, even when there are several cabinets.
CREATE VIEW legacy_inbound(doc,actor,loc,mode,stamp) AS SELECT NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_inbound INSTEAD OF INSERT ON legacy_inbound BEGIN
  SELECT RAISE(ABORT,'inbound validation failed')
    WHERE NOT EXISTS(SELECT 1 FROM locations WHERE id=NEW.loc AND type='center' AND is_active=1)
       OR NOT EXISTS(SELECT 1 FROM businessSetting WHERE onShelfInboundMethod=NEW.mode)
       OR NOT EXISTS(SELECT 1 FROM admin_user WHERE id=NEW.actor AND deleted_at IS NULL)
       OR EXISTS(SELECT 1 FROM inboundAndReturnOrder WHERE orderNo=json_extract(NEW.doc,'$.no'))
       OR NOT json_array_length(NEW.doc,'$.items');
  SELECT RAISE(ABORT,'existing stock or unresolved consumption')
    WHERE EXISTS(SELECT 1 FROM json_each(NEW.doc,'$.items') j
      WHERE EXISTS(SELECT 1 FROM inventory WHERE rfid=json_extract(j.value,'$.rfid'))
         OR EXISTS(SELECT 1 FROM consumableLog WHERE rfid=json_extract(j.value,'$.rfid'))
         OR EXISTS(SELECT 1 FROM pendingInboundOrder p JOIN legacy_spd_inbox b ON b.kind='in'
              AND b.order_no=p.orderNo AND b.reason<>'' WHERE p.rfid=json_extract(j.value,'$.rfid')
                AND p.type='pending' AND p.deleted_at IS NULL)
         OR (NEW.mode='hasOrder' AND coalesce(json_extract(j.value,'$.orderNo'),'')<>''
             AND NOT EXISTS(SELECT 1 FROM pendingInboundOrder WHERE rfid=json_extract(j.value,'$.rfid')
               AND orderNo=json_extract(j.value,'$.orderNo') AND type='pending' AND deleted_at IS NULL))
         OR EXISTS(SELECT 1 FROM pendingInboundOrder p JOIN warehousingExclusion e ON e.orderNo=p.orderNo
             WHERE p.rfid=json_extract(j.value,'$.rfid') AND p.type='pending' AND p.deleted_at IS NULL
               AND e.deleted_at IS NULL AND e.isRestored=0 AND (e.exclusionType='order'
                OR (e.exclusionType='code' AND p.code=e.code) OR (e.exclusionType='rfid' AND p.rfid=e.rfid)))
         OR (NEW.mode='noOrder' AND EXISTS(SELECT 1 FROM pendingInboundOrder
             WHERE rfid=json_extract(j.value,'$.rfid') AND type='pending' AND deleted_at IS NULL))
         OR (SELECT count(*) FROM pendingInboundOrder WHERE rfid=json_extract(j.value,'$.rfid')
             AND type='pending' AND deleted_at IS NULL)>1
         OR EXISTS(SELECT 1 FROM pendingInboundOrder p WHERE p.rfid=json_extract(j.value,'$.rfid')
             AND p.type='pending' AND p.deleted_at IS NULL AND (p.code<>json_extract(j.value,'$.code')
             OR p.quantity<>json_extract(j.value,'$.qty') OR p.batch<>json_extract(j.value,'$.batch')
             OR coalesce(p.unit,'')<>coalesce(json_extract(j.value,'$.unit'),'')
             OR (coalesce(p.rpNameTo,'')<>'' AND NOT EXISTS(SELECT 1 FROM SmartCabinetBinding WHERE id=json_extract(NEW.doc,'$.cab') AND rpName=p.rpNameTo))
             OR (p.cabinetID IS NOT NULL AND p.cabinetID<>json_extract(NEW.doc,'$.cab')))));
  INSERT INTO inboundAndReturnOrder(orderNo,userID,time,orderType,number,cabinetID,operationType,created_at,updated_at)
    VALUES(json_extract(NEW.doc,'$.no'),NEW.actor,NEW.stamp,NEW.mode,json_array_length(NEW.doc,'$.items'),
           json_extract(NEW.doc,'$.cab'),'inbound',NEW.stamp,NEW.stamp);
  INSERT INTO inventory(rfid,name,code,unit,number,price,spec,brand,manufacturer,dictionaryID,cabinetID,
                        status,current_location_id,expiryStatus,batch,expiryDate,productionDate,created_at,updated_at)
    SELECT json_extract(value,'$.rfid'),json_extract(value,'$.name'),json_extract(value,'$.code'),
           json_extract(value,'$.unit'),json_extract(value,'$.qty'),json_extract(value,'$.price'),
           json_extract(value,'$.spec'),json_extract(value,'$.brand'),json_extract(value,'$.manufacturer'),
           json_extract(value,'$.dictionaryID'),json_extract(NEW.doc,'$.cab'),'inStock',NEW.loc,'normal',
           json_extract(value,'$.batch'),json_extract(value,'$.expiryDate'),json_extract(value,'$.productionDate'),
           NEW.stamp,NEW.stamp FROM json_each(NEW.doc,'$.items');
  INSERT INTO inboundAndReturnDetail(name,brand,code,unit,manufacturer,spec,number,rfid,batch,cabinetID,
                                    inboundOutboundOrderID,expiryDate,productionDate,created_at,updated_at)
    SELECT i.name,i.brand,i.code,i.unit,i.manufacturer,i.spec,i.number,i.rfid,i.batch,i.cabinetID,
           h.id,i.expiryDate,i.productionDate,NEW.stamp,NEW.stamp
      FROM json_each(NEW.doc,'$.items') j JOIN inventory i ON i.rfid=json_extract(j.value,'$.rfid')
      JOIN inboundAndReturnOrder h ON h.orderNo=json_extract(NEW.doc,'$.no') ORDER BY j.key;
  INSERT INTO stock_movement(rfid,operation_type,status_to,location_to_id,operator_id,log_source_id,created_at,updated_at)
    SELECT d.rfid,'Inbound','inStock',NEW.loc,NEW.actor,'inbound_and_return_detail&'||d.id,NEW.stamp,NEW.stamp
      FROM inboundAndReturnOrder h JOIN inboundAndReturnDetail d ON d.inboundOutboundOrderID=h.id
      WHERE h.orderNo=json_extract(NEW.doc,'$.no');
  SELECT RAISE(ABORT,'missing inbound movement') WHERE changes()<>json_array_length(NEW.doc,'$.items');
  UPDATE pendingInboundOrder SET type='completed',cabinetID=json_extract(NEW.doc,'$.cab'),updated_at=NEW.stamp
    WHERE NEW.mode='hasOrder' AND type='pending' AND deleted_at IS NULL
      AND rfid IN (SELECT json_extract(value,'$.rfid') FROM json_each(NEW.doc,'$.items'));
END;

-- A second independent submission may share a second. Only an exact replay may
-- reuse the first receipt. Older, overlapping events without receipts require review.
CREATE UNIQUE INDEX legacy_door_key ON TakeAndReturnLog(field1) WHERE field1 GLOB 'legacy-door-*';
CREATE VIEW legacy_door(batch,actor,cab,opened,closed,room,stamp,receipt) AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_door INSTEAD OF INSERT ON legacy_door
WHEN NOT EXISTS(SELECT 1 FROM TakeAndReturnLog WHERE field1 GLOB 'legacy-door-*' AND field1=NEW.receipt)
BEGIN
  SELECT RAISE(ABORT,'ambiguous door submission') WHERE EXISTS(
    SELECT 1 FROM TakeAndReturnLog h WHERE h.operatorId=NEW.actor AND h.cabinetID=NEW.cab
      AND h.openDoorTime=NEW.opened AND h.closeDoorTime=NEW.closed AND (
        NEW.opened<>NEW.closed OR NOT EXISTS(SELECT 1 FROM TakeAndReturnLogDetail d WHERE d.operationRecordId=h.id)
        OR EXISTS(SELECT 1 FROM TakeAndReturnLogDetail d WHERE d.operationRecordId=h.id
          AND d.rfid IN (SELECT json_extract(value,'$.rfid') FROM json_each(NEW.batch)))));
  SELECT RAISE(ABORT,'invalid checkout status or location') WHERE EXISTS(
    SELECT 1 FROM json_each(NEW.batch) j LEFT JOIN inventory i ON i.rfid=json_extract(j.value,'$.rfid')
    LEFT JOIN locations l ON l.id=json_extract(j.value,'$.dest') AND l.is_active=1
    WHERE i.id IS NULL OR l.id IS NULL OR
      (json_extract(j.value,'$.kind')='take' AND i.status<>'inStock') OR
      (json_extract(j.value,'$.kind')='return' AND i.status NOT IN ('usedReturn','taken')) OR
      (json_extract(j.value,'$.expected') IS NOT NULL AND i.current_location_id<>json_extract(j.value,'$.expected'))
      OR (i.status='usedReturn' AND (SELECT type FROM consumableLog WHERE rfid=i.rfid
          ORDER BY creat_time DESC,id DESC LIMIT 1)=0));
  INSERT INTO TakeAndReturnLog(operatorId,isTake,isReturn,takedNum,returnNum,openDoorTime,closeDoorTime,cabinetID,created_at,field1)
    SELECT NEW.actor,sum(json_extract(value,'$.kind')='take')>0,sum(json_extract(value,'$.kind')='return')>0,
      sum(json_extract(value,'$.kind')='take'),sum(json_extract(value,'$.kind')='return'),
      NEW.opened,NEW.closed,NEW.cab,NEW.stamp,NEW.receipt FROM json_each(NEW.batch);
  INSERT INTO TakeAndReturnLogDetail(rfid,name,code,brand,spec,manufacturer,unit,batch,type,number,
                                    operationRecordId,expiryDate,productionDate,created_at)
    SELECT i.rfid,i.name,i.code,i.brand,i.spec,i.manufacturer,i.unit,i.batch,json_extract(j.value,'$.kind'),
      1,h.id,i.expiryDate,i.productionDate,NEW.stamp FROM json_each(NEW.batch) j
      JOIN inventory i ON i.rfid=json_extract(j.value,'$.rfid')
      JOIN TakeAndReturnLog h ON h.field1=NEW.receipt AND h.field1 GLOB 'legacy-door-*';
  INSERT INTO stock_movement(rfid,operation_type,status_from,status_to,location_from_id,location_to_id,
                             operator_id,log_source_id,created_at,updated_at)
    SELECT i.rfid,CASE d.type WHEN 'take' THEN 'Take' ELSE 'ReturnUnused' END,i.status,
      CASE d.type WHEN 'take' THEN 'taken' ELSE 'inStock' END,i.current_location_id,json_extract(j.value,'$.dest'),
      NEW.actor,'take_and_return_detail&'||d.id,NEW.stamp,NEW.stamp
      FROM json_each(NEW.batch) j JOIN inventory i ON i.rfid=json_extract(j.value,'$.rfid')
      JOIN TakeAndReturnLog h ON h.field1=NEW.receipt AND h.field1 GLOB 'legacy-door-*'
      JOIN TakeAndReturnLogDetail d ON d.operationRecordId=h.id AND d.rfid=i.rfid;
  SELECT RAISE(ABORT,'incomplete door log') WHERE changes()<>json_array_length(NEW.batch);
  UPDATE inventory SET (status,current_location_id)=
    (SELECT CASE json_extract(j.value,'$.kind') WHEN 'take' THEN 'taken' ELSE 'inStock' END,
            json_extract(j.value,'$.dest') FROM json_each(NEW.batch) j WHERE json_extract(j.value,'$.rfid')=inventory.rfid),
    operatingRoomID=NEW.room,updated_at=NEW.stamp
    WHERE rfid IN (SELECT json_extract(value,'$.rfid') FROM json_each(NEW.batch));
  SELECT RAISE(ABORT,'incomplete door update') WHERE changes()<>json_array_length(NEW.batch);
END;

CREATE VIEW legacy_transfer(doc,dest,actor,device,reason,stamp) AS SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_transfer INSTEAD OF INSERT ON legacy_transfer BEGIN
  SELECT RAISE(ABORT,'invalid transfer') WHERE EXISTS(
    SELECT 1 FROM transfer_orders WHERE orderNo=json_extract(NEW.doc,'$.no'))
    OR json_extract(NEW.doc,'$.src')=NEW.dest
    OR (SELECT count(*) FROM locations WHERE is_active=1 AND type='center'
      AND id IN (json_extract(NEW.doc,'$.src'),NEW.dest))<>2
    OR EXISTS(SELECT 1 FROM json_each(NEW.doc,'$.tags') j LEFT JOIN inventory i ON i.rfid=j.value
              WHERE i.id IS NULL OR i.status<>'inStock' OR i.current_location_id<>json_extract(NEW.doc,'$.src'));
  INSERT INTO transfer_orders(orderNo,from_location_id,to_location_id,reason,source_type,status,created_by,device_id,created_at,updated_at)
    VALUES(json_extract(NEW.doc,'$.no'),json_extract(NEW.doc,'$.src'),NEW.dest,NEW.reason,
           'pda_manual','applied',NEW.actor,NEW.device,NEW.stamp,NEW.stamp);
  INSERT INTO transfer_order_items(transfer_order_id,dictionaryID,code,rfid,name,spec,batch,manufacturer,brand,
                                   unit,productionDate,expiryDate,created_at,updated_at)
    SELECT h.id,i.dictionaryID,i.code,i.rfid,i.name,i.spec,i.batch,i.manufacturer,i.brand,i.unit,
      i.productionDate,i.expiryDate,NEW.stamp,NEW.stamp
    FROM json_each(NEW.doc,'$.tags') j JOIN inventory i ON i.rfid=j.value
      JOIN transfer_orders h ON h.orderNo=json_extract(NEW.doc,'$.no');
  INSERT INTO stock_movement(rfid,operation_type,status_from,status_to,location_from_id,location_to_id,
                             operator_id,device_id,log_source_id,created_at,updated_at)
    SELECT j.value,'Transfer','inStock','inStock',json_extract(NEW.doc,'$.src'),NEW.dest,NEW.actor,NEW.device,
      'transfer_pda&'||json_extract(NEW.doc,'$.no')||'&'||j.value,NEW.stamp,NEW.stamp
    FROM json_each(NEW.doc,'$.tags') j;
  UPDATE inventory SET current_location_id=NEW.dest,updated_at=NEW.stamp
    WHERE rfid IN (SELECT value FROM json_each(NEW.doc,'$.tags'));
  SELECT RAISE(ABORT,'incomplete transfer') WHERE changes()<>json_array_length(NEW.doc,'$.tags');
END;

-- Recalculate from the persisted snapshot at cancel time only. Never change
-- historical canceled orders with incomplete snapshots automatically.
CREATE TRIGGER legacy_cancel_stats AFTER UPDATE OF status ON inventory_task
WHEN NEW.status='canceled' AND OLD.status IN ('draft','running')
BEGIN
  UPDATE inventory_task SET (plannedCount,scannedCount,normalCount,missingCount,surplusCount)=
    (SELECT count(snapshotStatus),count(*) FILTER(WHERE scanStatus='scanned'),
      count(*) FILTER(WHERE snapshotStatus IS NOT NULL AND checkStatus='normal'),
      count(*) FILTER(WHERE snapshotStatus IS NOT NULL AND checkStatus IS NOT 'normal'),
      count(*) FILTER(WHERE snapshotStatus IS NULL AND checkStatus='overData')
     FROM inventory_task_detail WHERE taskId=NEW.taskId AND deleted_at IS NULL)
    WHERE id=NEW.id AND NEW.plannedCount=(SELECT count(snapshotStatus) FROM inventory_task_detail
      WHERE taskId=NEW.taskId AND deleted_at IS NULL) AND NEW.plannedCount=(SELECT count(DISTINCT rfid)
      FROM inventory_task_detail WHERE taskId=NEW.taskId AND deleted_at IS NULL AND snapshotStatus IS NOT NULL);
END;

CREATE VIEW legacy_supplier(tags,actor,doc,source,reason,dest,stamp) AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE TRIGGER legacy_apply_supplier INSTEAD OF INSERT ON legacy_supplier BEGIN
  SELECT RAISE(ABORT,'invalid supplier return')
    WHERE NOT EXISTS(SELECT 1 FROM admin_user WHERE id=NEW.actor AND deleted_at IS NULL)
    OR EXISTS(SELECT 1 FROM inboundAndReturnOrder WHERE orderNo=NEW.doc)
    OR NOT json_array_length(NEW.tags)
    OR json_array_length(NEW.tags)<>(SELECT count(DISTINCT value) FROM json_each(NEW.tags))
    OR EXISTS(SELECT 1 FROM json_each(NEW.tags) j LEFT JOIN inventory i ON i.rfid=j.value
              WHERE i.id IS NULL OR i.status NOT IN ('inStock','usedReturn')
                 OR (i.status='usedReturn' AND (SELECT type FROM consumableLog WHERE rfid=i.rfid
                        ORDER BY creat_time DESC,id DESC LIMIT 1)=0));
  SELECT RAISE(ABORT,'supplier order mismatch') WHERE NEW.source IS NOT NULL AND (
    (SELECT count(*) FROM returnOrder WHERE orderNo=NEW.source)<>1 OR
    EXISTS(SELECT 1 FROM legacy_return_check WHERE orderNo=NEW.source AND reason<>'') OR
    NOT EXISTS(SELECT 1 FROM legacy_return_tags r WHERE r.orderNo=NEW.source AND r.type='pending'
      AND json_array_length(r.tags)=json_array_length(NEW.tags)
      AND NOT EXISTS(SELECT value FROM json_each(NEW.tags) EXCEPT SELECT value FROM json_each(r.tags))));
  INSERT INTO inboundAndReturnOrder(orderNo,userID,time,orderType,number,cabinetID,operationType,reason,created_at,updated_at)
    SELECT NEW.doc,NEW.actor,NEW.stamp,CASE WHEN NEW.source IS NULL THEN 'noOrder' ELSE 'hasOrder' END,
      json_array_length(NEW.tags),CASE WHEN count(DISTINCT cabinetID)=1 THEN min(cabinetID)
      ELSE json_group_array(DISTINCT cabinetID) END,'return',NEW.reason,NEW.stamp,NEW.stamp
      FROM inventory WHERE rfid IN (SELECT value FROM json_each(NEW.tags));
  INSERT INTO inboundAndReturnDetail(name,brand,code,unit,manufacturer,spec,number,rfid,batch,cabinetID,
                                    inboundOutboundOrderID,expiryDate,productionDate,created_at,updated_at)
    SELECT i.name,i.brand,i.code,coalesce(i.unit,''),i.manufacturer,i.spec,i.number,i.rfid,i.batch,i.cabinetID,
           h.id,i.expiryDate,i.productionDate,NEW.stamp,NEW.stamp
      FROM json_each(NEW.tags) j JOIN inventory i ON i.rfid=j.value JOIN inboundAndReturnOrder h ON h.orderNo=NEW.doc;
  INSERT INTO inventory_archive(rfid,name,code,batch,manufacturer,brand,unit,archived_at,location_from_id,
                                location_to_id,operator_id,snapshot,created_at,updated_at)
    SELECT i.rfid,i.name,i.code,i.batch,i.manufacturer,i.brand,i.unit,NEW.stamp,i.current_location_id,
       coalesce(NEW.dest,i.current_location_id),NEW.actor,
       json_object('id',i.id,'rfid',i.rfid,'name',i.name,'code',i.code,'batch',i.batch,'manufacturer',i.manufacturer,
          'brand',i.brand,'unit',i.unit,'spec',i.spec,'number',i.number,'price',i.price,'status',i.status,
          'cabinetID',i.cabinetID,'operatingRoomID',i.operatingRoomID,'current_location_id',i.current_location_id,
          'productionDate',i.productionDate,'expiryDate',i.expiryDate,'dictionaryID',i.dictionaryID,
          'nearExpiryDays',i.nearExpiryDays,'expiryStatus',i.expiryStatus,'created_at',i.created_at,'updated_at',i.updated_at),
       NEW.stamp,NEW.stamp FROM inventory i WHERE i.rfid IN (SELECT value FROM json_each(NEW.tags));
  SELECT RAISE(ABORT,'incomplete archive') WHERE changes()<>json_array_length(NEW.tags);
  INSERT INTO stock_movement(rfid,operation_type,status_from,status_to,location_from_id,location_to_id,
                             operator_id,log_source_id,created_at,updated_at)
    SELECT d.rfid,'ReturnSupplier',i.status,'returnedToSupplier',i.current_location_id,coalesce(NEW.dest,i.current_location_id),
      NEW.actor,'inbound_and_return_detail&'||d.id,NEW.stamp,NEW.stamp
      FROM inboundAndReturnOrder h JOIN inboundAndReturnDetail d ON d.inboundOutboundOrderID=h.id
      JOIN inventory i ON i.rfid=d.rfid WHERE h.orderNo=NEW.doc;
  SELECT RAISE(ABORT,'incomplete supplier movements') WHERE changes()<>json_array_length(NEW.tags);
  UPDATE returnOrder SET type='completed',operatorID=NEW.actor,updated_at=NEW.stamp,
    cabinetID=(SELECT min(cabinetID) FROM inventory WHERE rfid IN (SELECT value FROM json_each(NEW.tags))
               HAVING count(DISTINCT cabinetID)=1)
      WHERE orderNo=NEW.source AND type='pending';
  SELECT RAISE(ABORT,'incomplete supplier order') WHERE NEW.source IS NOT NULL AND changes()<>1;
  DELETE FROM inventory WHERE rfid IN (SELECT value FROM json_each(NEW.tags));
  SELECT RAISE(ABORT,'incomplete supplier return') WHERE changes()<>json_array_length(NEW.tags);
END;
COMMIT;
