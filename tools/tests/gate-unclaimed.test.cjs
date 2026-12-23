const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');

const gateSrc = fs.readFileSync(path.resolve(__dirname, '../../scripts/hv3/stock/gate.js'), 'utf8');
const unclaimedSrc = fs.readFileSync(path.resolve(__dirname, '../../scripts/hv3/warning/gate_unclaimed.js'), 'utf8');
const ddl = fs.readFileSync(path.resolve(__dirname, '../../sql/gate_unclaimed_record.sql'), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));

function makeEnv({ sessionUserId = 7, userRow = { id: 7, name: '张护士', status: 'enabled' }, inventory = [], dicts = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(ddl);
  db.exec(`CREATE TABLE admin_user (id INTEGER PRIMARY KEY, name TEXT, status TEXT, deleted_at TEXT);`);
  if (userRow) {
    db.prepare('INSERT INTO admin_user(id, name, status, deleted_at) VALUES (?, ?, ?, NULL)').run(
      userRow.id, userRow.name, userRow.status
    );
  }

  class Query {
    Get({ sql }) {
      return db.prepare(sql.stmt).all(...(sql.args || []));
    }
    Run({ sql }) {
      return db.prepare(sql.stmt).run(...(sql.args || []));
    }
  }

  const scope = vm.createContext({
    Query,
    log: { Error() {} },
    Process(name, ...args) {
      if (name === 'models.hv3.stock.inventory.Get') {
        const values = args[0].wheres[0].value;
        return inventory.filter(r => values.includes(r.rfid));
      }
      if (name === 'models.hv3.dictionary.all.Get') {
        const w = args[0].wheres[0];
        return dicts.filter(d => w.value.includes(d[w.column]));
      }
      if (name === 'session.get' && args[0] === 'user_id') return sessionUserId;
      if (name === 'scripts.return.Success') return { status: 200, message: args[1] || 'ok', data: args[0] };
      if (name === 'scripts.return.Error') return { status: args[1] || 500, message: args[2] || 'error', data: args[0] };
      throw new Error(`unexpected Process: ${name}`);
    },
  });
  vm.runInContext(gateSrc, scope);
  vm.runInContext(unclaimedSrc, scope);
  return {
    db,
    upload: p => plain(scope.uploadUnclaimedRecords(p)),
    query: p => plain(scope.getGateUnclaimedRecords(p)),
    handle: p => plain(scope.handleGateUnclaimed(p)),
  };
}

test('uploadUnclaimedRecords 幂等入库并从库存/字典补齐缺失字段', () => {
  const env = makeEnv({
    inventory: [{ rfid: '202611061459530050', name: '', code: '03102-0001', spec: '', manufacturer: '', unit: '', batch: '153764', dictionaryID: 12 }],
    dicts: [{ id: 12, name: '一次性冲洗吸引器', specifiacation: '121-33004', subCode: '03102-0001', manufacturer: '杭州迈瑞', unit: '个' }],
  });
  const payload = {
    deviceId: 'gate-118',
    records: [
      { eventId: 'evt-1', batchId: 82302, rfid: '202611061459530050', detectedTs: 1797811099274, silentRecordOnly: true, batchInStockCount: 1 },
      { eventId: 'evt-1', batchId: 82302, rfid: '202611061459530050', detectedTs: 1797811099274 },
    ],
  };
  const r1 = env.upload(payload);
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.data, { acceptedIds: ['evt-1'], duplicateIds: ['evt-1'] });

  const r2 = env.upload(payload);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.data, { acceptedIds: [], duplicateIds: ['evt-1', 'evt-1'] });

  const list = env.query({ page: 1, pagesize: 10, rfid: '202611061459530050' });
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 1);
  const item = list.data.items[0];
  assert.equal(item.name, '一次性冲洗吸引器');
  assert.equal(item.spec, '121-33004');
  assert.equal(item.manufacturer, '杭州迈瑞');
  assert.equal(item.unit, '个');
  assert.equal(item.batch, '153764');
  assert.equal(item.silentRecordOnly, true);
  assert.equal(item.handlingMethod, null);
});

test('uploadUnclaimedRecords 拒绝非法载荷', () => {
  const env = makeEnv();
  for (const bad of [
    null,
    { deviceId: 'gate-118' },
    { deviceId: '', records: [] },
    { deviceId: 'gate-118', records: [], extra: 1 },
    { deviceId: 'gate-118', records: [{ eventId: 'e1', batchId: -1, rfid: 'R1', detectedTs: 1797811099274 }] },
    { deviceId: 'gate-118', records: [{ eventId: 'e1', batchId: 1, rfid: 'BAD TAG', detectedTs: 1797811099274 }] },
    { deviceId: 'gate-118', records: [{ eventId: 'e1', batchId: 1, rfid: 'R1', detectedTs: 123 }] },
  ]) {
    assert.equal(env.upload(bad).status, 400);
  }
});

test('handleGateUnclaimed 支持批量处理、校验会话并拒绝重复处理', () => {
  const env = makeEnv();
  env.upload({
    deviceId: 'gate-118',
    records: [
      { eventId: 'e1', batchId: 1, rfid: 'R1', detectedTs: 1797811099000, name: '耗材A' },
      { eventId: 'e2', batchId: 2, rfid: 'R2', detectedTs: 1797811100000, name: '耗材B' },
    ],
  });
  const pending = env.query({ page: 1, pagesize: 10, handleStatus: 'pending' });
  assert.equal(pending.data.total, 2);
  const ids = pending.data.items.map(i => i.id);

  assert.equal(env.handle({ ids: [ids[0]], handlingMethod: 'invalid' }).status, 400);
  const h = env.handle({ ids: [ids[0]], handlingMethod: 'processed', handleRemark: '已核实取回' });
  assert.equal(h.status, 200);
  assert.equal(h.data.updated, 1);
  assert.equal(h.data.handlerName, '张护士');

  assert.equal(env.handle({ ids: [ids[0]], handlingMethod: 'ignored' }).status, 409);
  assert.equal(env.query({ page: 1, pagesize: 10, handleStatus: 'handled' }).data.total, 1);
  assert.equal(env.query({ page: 1, pagesize: 10, handleStatus: 'pending' }).data.total, 1);
  assert.equal(env.query({ page: 1, pagesize: 10, consumable: '耗材B' }).data.total, 1);

  const noAuth = makeEnv({ sessionUserId: null });
  noAuth.upload({ deviceId: 'gate-118', records: [{ eventId: 'e3', batchId: 3, rfid: 'R3', detectedTs: 1797811100000 }] });
  const r3 = noAuth.query({ page: 1, pagesize: 10 }).data.items[0];
  assert.equal(noAuth.handle({ ids: [r3.id], handlingMethod: 'processed' }).status, 401);
});
