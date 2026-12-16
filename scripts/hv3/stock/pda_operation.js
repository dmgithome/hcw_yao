// 每次提交只有一次 INSERT。回执、库存、业务单据与流水在该语句的数据库事务内生效。
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value)
      .sort()
      .forEach((k) => {
        out[k] = ordered(value[k]);
      });
    return out;
  }
  return value;
}

function previous(kind, body) {
  const row = Process('models.hv3.stock.pda_operation.Get', {
    select: ['kind', 'request_body', 'receipt'],
    wheres: [{ column: 'request_key', value: body.request_id }],
    limit: 1
  })[0];
  if (!row) return null;
  if (
    row.kind !== kind ||
    JSON.stringify(ordered(row.request_body)) !== JSON.stringify(ordered(body))
  ) {
    return {
      status: 409,
      request_id: body.request_id,
      message: '提交编号已用于其他内容',
      data: null
    };
  }
  const receipt = row.receipt;
  if (
    kind === 'checkout' &&
    receipt.status === 200 &&
    (receipt.data.takeCount || receipt.data.returnCount)
  ) {
    // 业务历史可以归档，重发必须仍返回第一次提交时生成的编号。
    const ids = Process('models.hv3.stock.pda_checkout_receipt.Get', {
      select: ['record_id', 'detail_ids'],
      wheres: [{ column: 'request_key', value: body.request_id }],
      limit: 1
    })[0];
    if (!ids) throw new Error('缺少取用归还回执编号');
    receipt.data.recordId = ids.record_id;
    receipt.data.detailIdsByRfid = ids.detail_ids;
  }
  return receipt;
}

function submit(kind, body) {
  try {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return { status: 400, message: '请求格式错误', data: null };
    if (!body.request_id) body.request_id = Process('utils.str.UUID');
    if (typeof body.request_id !== "string" || !/^[a-zA-Z0-9-]{1,48}$/.test(body.request_id))
      return { status: 400, message: '提交编号格式错误', data: null };
    const prior = previous(kind, body);
    if (prior) return prior;
    const builders = {
      transfer: 'transfer.prepareSubmission',
      inbound: 'inbound.prepareSubmission',
      checkout: 'stock.prepareCheckout'
    };
    const prepared = Process('scripts.hv3.stock.' + builders[kind], body);
    const receipt = prepared.receipt || prepared;
    if (!receipt || !Number.isInteger(receipt.status)) throw new Error('操作结果不完整');
    receipt.request_id = body.request_id;
    if (receipt.status >= 500 || [401, 403, 408, 429].includes(receipt.status)) return receipt;
    // 主单、明细、预警和流水使用同一业务时间。SQLite CURRENT_TIMESTAMP 为 UTC。
    const changes = prepared.changes || {};
    changes.submittedAt = (changes.inboundHeaders && changes.inboundHeaders[0]?.time) ||
      (changes.checkoutHeaders && changes.checkoutHeaders[0]?.created_at) ||
      Process('scripts.hv3.utils.time.testCurrentTimeInTimezone');
    if (siteRules()) {
      const conflict = siteChanges(kind, body, changes);
      if (conflict) {
        // 确定性拒绝与成功回执都保存。瞬时数据库异常仍交由外层返回待确认。
        Object.assign(receipt, conflict);
        for (const key of Object.keys(changes)) if (key !== 'submittedAt') delete changes[key];
      }
      assertSiteTriggers();
    } else {
      ensureInstalled();
    }
    try {
      Process('models.hv3.stock.pda_operation.Create', {
        request_key: body.request_id,
        kind,
        request_body: body,
        changes,
        receipt
      });
    } catch (error) {
      const concurrent = previous(kind, body);
      if (concurrent) return concurrent;
      throw error;
    }
    return previous(kind, body);
  } catch (error) {
    log.Error('库存提交未确认 %v', error.message);
    return {
      status: 503, request_id: body && body.request_id,
      message: '库存提交待确认，请使用原提交编号重试',
      data: null
    };
  }
}

function triggerSQL(db) {
  const mysql = db === 'mysql',
    pg = db === 'postgres';
  const q = (s) => (mysql ? '`' + s + '`' : '"' + s + '"');
  const cast = (val, type) => (pg && type ? 'CAST(' + val + ' AS ' + type + ')' : val);
  const rows = (key) =>
    pg
      ? "jsonb_array_elements(COALESCE(NEW.changes::jsonb->'" + key + "','[]'::jsonb)) AS j(doc)"
      : mysql
        ? "JSON_TABLE(NEW.changes, '$." + key + "[*]' COLUMNS(doc JSON PATH '$')) AS j"
        : "json_each(NEW.changes, '$." + key + "') AS j";
  const field = (key, type) => {
    const value = pg
      ? "(j.doc->>'" + key + "')"
      : mysql
        ? "NULLIF(JSON_UNQUOTE(JSON_EXTRACT(j.doc,'$." + key + "')),'null')"
        : "json_extract(j.value,'$." + key + "')";
    return cast(value, type);
  };
  // PostgreSQL 的枚举是实际列类型。让数据库按目标模型解析，避免依赖引擎生成的枚举名。
  const native = (table, column, key, type) =>
    pg
      ? '(jsonb_populate_record(NULL::' +
        q(table) +
        ",jsonb_build_object('" +
        column +
        "',j.doc->'" +
        key +
        "')))." +
        q(column)
      : field(key, type);
  const insert = (table, cols, expressions, source, extra = '') =>
    'INSERT INTO ' +
    q(table) +
    ' (' +
    cols.map(q).join(',') +
    ') SELECT ' +
    expressions.join(',') +
    ' FROM ' +
    rows(source) +
    ' ' +
    extra +
    ';';
  const submittedAt = pg
    ? "CAST(NEW.changes::jsonb->>'submittedAt' AS timestamp)"
    : mysql
      ? "JSON_UNQUOTE(JSON_EXTRACT(NEW.changes,'$.submittedAt'))"
      : "json_extract(NEW.changes,'$.submittedAt')";
  const sql = [];
  const assertNone = (select) =>
    pg
      ? 'IF EXISTS (' + select + ") THEN RAISE EXCEPTION 'stock changed during submission'; END IF;"
      : mysql
        ? 'IF EXISTS (' +
          select +
          ") THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='stock changed during submission'; END IF;"
        : 'SELECT CASE WHEN EXISTS (' +
          select +
          ") THEN RAISE(ABORT,'stock changed during submission') END;";
  // 锁住本次校验的库存行；并发的新建由 inventory.rfid 唯一键裁决。
  const locks =
    'SELECT i.id FROM inventory i JOIN ' +
    rows('updates') +
    ' ON i.id=' +
    field('id', 'bigint') +
    ' ORDER BY i.id FOR UPDATE';
  if (pg) sql.push('PERFORM locked.id FROM (' + locks + ') locked;');
  if (mysql)
    sql.push(
      'UPDATE inventory i JOIN ' +
        rows('updates') +
        ' ON i.id=' +
        field('id', 'bigint') +
        ' SET i.id=i.id;'
    );
  const same = (left, right) =>
    pg
      ? left + ' IS NOT DISTINCT FROM ' + right
      : mysql
        ? left + ' <=> ' + right
        : left + ' IS ' + right;
  sql.push(
    assertNone(
      'SELECT 1 FROM ' +
        rows('updates') +
        ' LEFT JOIN inventory i ON i.id=' +
        field('id', 'bigint') +
        ' WHERE i.id IS NULL OR i.rfid<>' +
        field('rfid') +
        ' OR NOT (' +
        same(pg ? 'i.status::text' : 'i.status', field('oldStatus')) +
        ') OR NOT (' +
        same('i.current_location_id', field('oldLocation', 'bigint')) +
        ')'
    )
  );
  // 以受影响库存行的主键关联新状态，一个提交中每个标签只出现一次。
  const assignments = [
    ['status', 'status', null],
    ['current_location_id', 'location', 'bigint'],
    ['operatingRoomID', 'room', 'bigint']
  ];
  const join = 'i.id=' + field('id', 'bigint');
  if (mysql)
    sql.push(
      'UPDATE inventory i JOIN ' +
        rows('updates') +
        ' ON ' +
        join +
        ' SET ' +
        assignments
          .map(([col, k, t]) => 'i.' + q(col) + '=' + native('inventory', col, k, t))
          .join(',') +
        ',i.updated_at=' + submittedAt + ';'
    );
  else
    sql.push(
      'UPDATE inventory SET ' +
        assignments.map(([col, k, t]) => q(col) + '=' + native('inventory', col, k, t)).join(',') +
        ',updated_at=' + submittedAt + ' FROM ' +
        rows('updates') +
        ' WHERE ' +
        'inventory.id=' + field('id', 'bigint') +
        ';'
    );

  function addRows(table, source, columns, types = {}, overrides = {}) {
    const cols = columns.split(' ');
    sql.push(
      insert(
        table,
        cols,
        cols.map((c) => overrides[c] || native(table, c, c, types[c])),
        source
      )
    );
  }
  const stamp = {
    created_at: submittedAt,
    updated_at: submittedAt
  };
  const nums = {
    id: 'bigint',
    dictionaryID: 'bigint',
    number: 'integer',
    cabinetID: 'bigint',
    current_location_id: 'bigint'
  };
  addRows(
    'inventory',
    'inserts',
    'rfid name code unit number price spec brand manufacturer dictionaryID cabinetID status current_location_id expiryStatus batch expiryDate productionDate created_at updated_at',
    nums,
    stamp
  );
  // json 路径缺失表示此业务没有该类写入，所有语句都在同一事务中。
  addRows(
    'transfer_orders',
    'transferHeaders',
    'orderNo from_location_id to_location_id reason source_type status created_by device_id created_at updated_at',
    {
      from_location_id: 'bigint',
      to_location_id: 'bigint',
      created_by: 'bigint'
    },
    stamp
  );
  const idFor = (table, column, value) =>
    '(SELECT h.id FROM ' + q(table) + ' h WHERE h.' + q(column) + '=' + value + ')';
  const transferID = idFor('transfer_orders', 'orderNo', field('orderNo'));
  addRows(
    'transfer_order_items',
    'transferItems',
    'transfer_order_id dictionaryID code rfid name spec batch manufacturer brand unit productionDate expiryDate created_at updated_at',
    nums,
    Object.assign({ transfer_order_id: transferID }, stamp)
  );
  const inboundID = idFor('inboundAndReturnOrder', 'orderNo', field('orderNo'));
  addRows(
    'inboundAndReturnOrder',
    'inboundHeaders',
    'orderNo userID time orderType number cabinetID operationType created_at updated_at',
    {
      userID: 'bigint',
      number: 'integer',
      time: 'timestamp',
      cabinetID: 'json'
    },
    stamp
  );
  addRows(
    'inboundAndReturnDetail',
    'inboundItems',
    'name code spec manufacturer brand unit rfid batch number inboundOutboundOrderID cabinetID expiryDate productionDate created_at updated_at',
    nums,
    Object.assign({ inboundOutboundOrderID: inboundID }, stamp)
  );
  const pendingIds = 'SELECT ' + field('rfid') + ' FROM ' + rows('pending');
  sql.push(
    'UPDATE ' +
      q('pendingInboundOrder') +
      " SET type='completed', " +
      q('cabinetID') +
      '=(SELECT ' +
      field('cabinetID', 'bigint') +
      ' FROM ' +
      rows('pending') +
      ' LIMIT 1), updated_at=' + submittedAt + ' WHERE deleted_at IS NULL AND rfid IN (' +
      pendingIds +
      ');'
  );
  const checkoutID = idFor('TakeAndReturnLog', 'field1', 'NEW.request_key');
  addRows(
    'TakeAndReturnLog',
    'checkoutHeaders',
    'operatorId openDoorTime closeDoorTime isTake isReturn takedNum returnNum cabinetID created_at field1',
    {
      operatorId: 'bigint',
      openDoorTime: 'timestamp',
      closeDoorTime: 'timestamp',
      isTake: 'boolean',
      isReturn: 'boolean',
      takedNum: 'integer',
      returnNum: 'integer',
      cabinetID: 'bigint',
      created_at: 'timestamp'
    },
    { field1: 'NEW.request_key' }
  );
  addRows(
    'TakeAndReturnLogDetail',
    'checkoutItems',
    'rfid name code brand spec manufacturer unit batch type number operationRecordId expiryDate productionDate created_at',
    nums,
    { operationRecordId: checkoutID, created_at: submittedAt }
  );
  const aggregate = pg ? 'jsonb_object_agg' : mysql ? 'JSON_OBJECTAGG' : 'json_group_object';
  sql.push(
    'INSERT INTO pda_checkout_receipt (request_key,record_id,detail_ids,created_at,updated_at) ' +
      'SELECT NEW.request_key,h.id,(SELECT ' +
      aggregate +
      '(d.rfid,d.id) FROM ' +
      q('TakeAndReturnLogDetail') +
      ' d WHERE d.' +
      q('operationRecordId') +
      '=h.id),' + submittedAt + ',' + submittedAt + ' FROM ' +
      q('TakeAndReturnLog') +
      " h WHERE NEW.kind='checkout' AND h.field1=NEW.request_key;"
  );
  addRows(
    'overtakeWarning',
    'warnings',
    'name code spec brand manufacturer unit rfid batch userName userID overtakeType takeReturnType cabinetID created_at',
    { userID: 'bigint', cabinetID: 'bigint' },
    { created_at: submittedAt }
  );
  const concat = (a, b) => (mysql ? 'CONCAT(' + a + ',' + b + ')' : a + ' || ' + b);
  const detailID = (table, fk, head) =>
    '(SELECT d.id FROM ' +
    q(table) +
    ' d WHERE d.' +
    q(fk) +
    '=' +
    head +
    ' AND d.rfid=' +
    field('rfid') +
    ')';
  const source =
    "CASE WHEN NEW.kind='checkout' THEN " +
    concat(
      "'take_and_return_detail&'",
      detailID('TakeAndReturnLogDetail', 'operationRecordId', checkoutID)
    ) +
    " WHEN NEW.kind='inbound' THEN " +
    concat(
      "'inbound_and_return_detail&'",
      detailID('inboundAndReturnDetail', 'inboundOutboundOrderID', inboundID)
    ) +
    ' ELSE ' +
    field('log_source_id') +
    ' END';
  addRows(
    'stock_movement',
    'movements',
    'rfid operation_type status_from status_to location_from_id location_to_id operator_id device_id log_source_id created_at updated_at',
    {
      location_from_id: 'bigint',
      location_to_id: 'bigint',
      operator_id: 'bigint'
    },
    Object.assign({ log_source_id: source }, stamp)
  );
  const name = 'pda_apply_operation_v2';
  const event = ' AFTER INSERT ON pda_operation FOR EACH ROW ';
  if (pg)
    return [
      'CREATE OR REPLACE FUNCTION ' +
        name +
        '() RETURNS trigger LANGUAGE plpgsql AS $pda$ BEGIN ' +
        sql.join('\n') +
        ' RETURN NEW; END; $pda$',
      'CREATE TRIGGER ' + name + event + 'EXECUTE FUNCTION ' + name + '()'
    ];
  return ['CREATE TRIGGER ' + name + event + 'BEGIN ' + sql.join('\n') + ' END'];
}

function assertSiteTriggers() {
  const expected = {
    pda_apply_site_v1: 'pda_operation',
    legacy_apply_door: 'legacy_door',
    legacy_apply_inbound: 'legacy_inbound',
    legacy_apply_transfer: 'legacy_transfer'
  };
  const triggers = new Query('default').Get({sql: {
    stmt: "SELECT name,tbl_name AS target FROM sqlite_master WHERE type='trigger' " +
      "AND tbl_name IN ('pda_operation','legacy_door','legacy_inbound','legacy_transfer')"
  }});
  const inbox = new Query('default').Get({sql: {
    stmt: "SELECT name FROM sqlite_master WHERE type='table' AND name='legacy_spd_inbox'"
  }});
  if (!inbox.length || triggers.length !== Object.keys(expected).length ||
      triggers.some(row => expected[row.name] !== row.target))
    throw new Error('现场回执规则未正确安装');
}

function ensureInstalled() {
  // 现场回执和通用回执不能叠加。现场库只核对，不执行任何 DDL。
  if (siteRules()) return assertSiteTriggers();
  const driver = String(Process('utils.env.Get', 'YAO_DB_DRIVER'));
  const db = /sqlite/i.test(driver)
    ? 'sqlite'
    : /mysql/i.test(driver)
      ? 'mysql'
      : /postgres/i.test(driver)
        ? 'postgres'
        : '';
  if (!db) throw new Error('库存操作不支持此数据库类型');
  const query = new Query('default');
  const check =
    db === 'sqlite'
      ? "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='pda_operation' AND name='pda_apply_operation_v2'"
      : db === 'mysql'
        ? "SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table='pda_operation' AND trigger_name='pda_apply_operation_v2'"
        : "SELECT tgname FROM pg_trigger WHERE tgrelid='pda_operation'::regclass AND tgname='pda_apply_operation_v2'";
  const installed = () => query.Get({ sql: { stmt: check } }).length > 0;
  if (installed()) return;
  try {
    // 仅移除旧版，避免多实例同时升级时删除刚安装的 v2。
    const dropOld = 'DROP TRIGGER IF EXISTS pda_apply_operation_v1' +
      (db === 'postgres' ? ' ON pda_operation' : '');
    query.Run({ sql: { stmt: dropOld } });
    triggerSQL(db).forEach((stmt) => query.Run({ sql: { stmt } }));
  } catch (error) {
    if (!installed()) throw error;
  }
}

// 有现场核对表的 SQLite 库必须经过已安装的单据规则。缺少规则时禁止降级写入。
function siteRules() {
  if (!/sqlite/i.test(String(Process('utils.env.Get', 'YAO_DB_DRIVER')))) return false;
  const rows = new Query('default').Get({sql: {
    stmt: "SELECT name FROM sqlite_master WHERE name IN ('legacy_spd_inbox','pda_apply_site_v1','legacy_apply_inbound','legacy_apply_transfer','legacy_apply_door') LIMIT 1"
  }});
  return rows.length === 1;
}

function siteChanges(kind, body, changes) {
  if (kind === 'inbound' && changes.inboundHeaders && changes.inboundHeaders.length) {
    const h = changes.inboundHeaders[0];
    changes.doc = {
      no: h.orderNo, cab: h.cabinetID,
      items: changes.inboundItems.map(item => ({
        ...item, qty: item.number, orderNo: item.sourceOrderNo
      }))
    };
  }
  if (kind === 'inbound' && changes.doc) {
    // 预检只负责给出明确回执。现场事务触发器仍在写入时重新核对全部条件。
    const mismatch = new Query('default').Get({ sql: {
      stmt: "WITH lines AS (SELECT json_extract(value,'$.rfid') tag,json_extract(value,'$.orderNo') source," +
        "json_extract(value,'$.code') code,json_extract(value,'$.batch') batch,json_extract(value,'$.unit') unit," +
        "json_extract(value,'$.qty') qty FROM json_each(?)) " +
        "SELECT 1 AS mismatch FROM lines j LEFT JOIN pendingInboundOrder p ON p.rfid=j.tag AND p.type='pending' AND p.deleted_at IS NULL " +
        "WHERE (?='hasOrder' AND j.source<>'' AND p.orderNo IS NOT j.source) OR (p.id IS NOT NULL AND (" +
        "?='noOrder' OR p.code IS NOT j.code OR p.batch IS NOT j.batch OR p.quantity IS NOT j.qty " +
        "OR coalesce(p.unit,'')<>coalesce(j.unit,'') OR p.cabinetID<>? " +
        "OR (coalesce(p.rpNameTo,'')<>'' AND NOT EXISTS(SELECT 1 FROM SmartCabinetBinding b WHERE b.id=? AND b.rpName=p.rpNameTo)) " +
        "OR EXISTS(SELECT 1 FROM pendingInboundOrder x WHERE x.rfid=p.rfid AND x.id<>p.id AND x.type='pending' AND x.deleted_at IS NULL) " +
        "OR EXISTS(SELECT 1 FROM legacy_spd_inbox b WHERE b.kind='in' AND b.order_no=p.orderNo AND b.reason<>'') " +
        "OR EXISTS(SELECT 1 FROM warehousingExclusion e WHERE e.orderNo=p.orderNo AND e.deleted_at IS NULL AND e.isRestored=0 AND " +
        "(e.exclusionType='order' OR (e.exclusionType='code' AND e.code=p.code) OR (e.exclusionType='rfid' AND e.rfid=p.rfid))))) LIMIT 1",
      args: [JSON.stringify(changes.doc.items),body.type,body.type,changes.doc.cab,changes.doc.cab]
    }});
    if (mismatch.length) return {status: 409, request_id: body.request_id, message: '待办件数、单位、编码、批次或仓库不符，整批未入库', data: null};
  }
  if (kind === 'transfer' && changes.transferHeaders) {
    const byOrder = new Map(changes.transferHeaders.map(h =>
      [h.orderNo, {src: h.from_location_id, no: h.orderNo, tags: []}]));
    changes.transferItems.forEach(row => byOrder.get(row.orderNo).tags.push(row.rfid));
    changes.docs = Array.from(byOrder.values());
  }
  if (kind === 'checkout' && changes.checkoutHeaders && changes.checkoutHeaders.length) {
    changes.batch = changes.updates.map(row => ({
      rfid: row.rfid, kind: row.status === 'taken' ? 'take' : 'return',
      expected: row.oldLocation, dest: row.location
    }));
    const stale = new Query('default').Get({sql: {
      stmt: "SELECT i.rfid FROM inventory i JOIN json_each(?) j ON i.rfid=json_extract(j.value,'$.rfid') " +
        "WHERE json_extract(j.value,'$.kind')='return' AND i.status='usedReturn' AND " +
        "(SELECT type FROM consumableLog WHERE rfid=i.rfid ORDER BY creat_time DESC,id DESC LIMIT 1)=0 LIMIT 1",
      args: [JSON.stringify(changes.batch)]
    }});
    if (stale.length) return {status: 409, request_id: body.request_id, message: '耗材已消耗，禁止归还', data: null};
  }
  return null;
}
