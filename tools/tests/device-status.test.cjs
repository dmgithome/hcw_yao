const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');

const read = file => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE cabinet(id INTEGER PRIMARY KEY, name TEXT, macAddress TEXT, status TEXT);
    INSERT INTO cabinet VALUES (1,'领还台','mock117','online'), (2,'其他','mock118','offline');
    CREATE TABLE SystemExceptionRecords(id INTEGER PRIMARY KEY,cabinetID INTEGER,time TEXT,reason TEXT,
      status TEXT,type TEXT,position TEXT,created_at TEXT,updated_at TEXT);`);
  const manual = [];
  const scope = vm.createContext({
    log: {Error() {}},
    Query: class {
      Get({sql}) { return db.prepare(sql.stmt).all(...(sql.args || [])); }
      Run({sql}) { db.exec(sql.stmt); }
    },
    Process(proc, ...args) {
      if (proc === 'scripts.return.Success') return {status:200, data:args[0]};
      if (proc === 'scripts.return.Error') return {status:args[1], data:null};
      if (proc === 'scripts.hv3.utils.time.testCurrentTimeInTimezone') return '2026-12-16 19:03:05';
      if (proc === 'models.hv3.log.error.Create') return manual.push(args[0]);
      if (proc === 'models.hv3.cabinet.cabinet.Get') {
        return db.prepare('SELECT * FROM cabinet WHERE id=?').all(args[0].wheres[0].value);
      }
      if (proc === 'models.hv3.cabinet.cabinet.Update') {
        return db.prepare('UPDATE cabinet SET status=? WHERE id=?').run(args[1].status,args[0]);
      }
      throw Error(proc);
    }
  });
  for (const file of ['cabinet/cabinet.js','log/error.js']) vm.runInContext(read('scripts/hv3/' + file), scope);
  return {
    db, manual, scope,
    report: (status, fields={}) => scope.reportDeviceStatus({id:1, macAddress:'mock117', status, ...fields}),
    alarms: () => db.prepare('SELECT * FROM SystemExceptionRecords ORDER BY id').all(),
    current: () => db.prepare('SELECT status FROM cabinet WHERE id=1').get().status
  };
}

test('登录页只上报匹配设备的状态，通用异常接口仍校验登录', t => {
  const cabinet = JSON.parse(read('apis/hv3/cabinet.http.yao'));
  const errors = JSON.parse(read('apis/hv3/error.http.yao'));
  const route = cabinet.paths.find(r => r.path === '/reportDeviceStatus');
  assert.equal(route.method, 'POST');
  assert.equal(route.guard, '-');
  assert.equal(route.process, 'scripts.hv3.cabinet.cabinet.reportDeviceStatus');
  assert.equal(errors.paths.find(r => r.path === '/addErrorLog').guard ?? errors.guard, 'bearer-jwt');
  const f = fixture(t);
  for (const data of [null,{}, {id:1, status:'offline'}, {id:1, macAddress:1, status:'offline'}]) {
    assert.equal(f.scope.reportDeviceStatus(data).status,400);
  }
  for (const fields of [{id:'1'},{id:0},{id:1.2},{status:'fault'},{macAddress:''},{name:'fake'},{time:'fake'}]) {
    assert.equal(f.report('offline',fields).status,400);
  }
  assert.equal(f.report('offline',{id:2}).status,404);
  assert.equal(f.report('offline',{macAddress:'other'}).status,404);
  assert.equal(f.current(),'online');
  assert.equal(f.alarms().length,0);
});

test('仅在线转离线生成一条异常，初始离线、重试及恢复不重复记，第二次断线另计', t => {
  const f=fixture(t);
  assert.equal(f.report('offline',{id:2,macAddress:'mock118'}).data,true);
  assert.equal(f.alarms().length,0);
  for (let i=1;i<=2;i++) {
    for (let n=0;n<5;n++) assert.equal(f.report('offline').data,true);
    assert.equal(f.current(),'offline');
    assert.equal(f.alarms().length,i);
    const row=f.alarms()[i-1];
    assert.equal(row.cabinetID,1);
    assert.equal(row.position,'领还台');
    assert.equal(row.type,'hardwareCommunicationException');
    assert.equal(row.reason,JSON.stringify('设备离线'));
    assert.equal(row.status,'400');
    assert.equal(row.time,row.created_at);
    for (let n=0;n<2;n++) assert.equal(f.report('online').data,true);
    assert.equal(f.current(),'online');
    assert.equal(f.alarms().length,i);
  }
});

test('异常写入失败则状态回滚，修复后重试只记录一次，错误的同名触发器也要拒绝', t => {
  const f=fixture(t);
  f.db.exec("CREATE TRIGGER fail BEFORE INSERT ON SystemExceptionRecords BEGIN SELECT RAISE(ABORT,'fail'); END");
  assert.equal(f.report('offline').status,503);
  assert.equal(f.current(),'online');
  assert.equal(f.alarms().length,0);
  f.db.exec('DROP TRIGGER fail');
  assert.equal(f.report('offline').data,true);
  assert.equal(f.alarms().length,1);
  f.report('online');
  f.db.exec('DROP TRIGGER hcw_cabinet_offline_v1; CREATE TRIGGER hcw_cabinet_offline_v1 AFTER UPDATE ON cabinet BEGIN SELECT 1; END');
  assert.equal(f.report('offline').status,503);
  assert.equal(f.current(),'online');
});

test('旧版状态更新与已登录的重复上报只记一次，不吞掉其他异常和过往同名记录', t => {
  const f=fixture(t);
  const old = {cabinetID:1,reason:'设备离线',type:'hardwareCommunicationException',status:'400',position:'领还台',datetime:'2026-12-16 19:03:05'};
  assert.equal(f.scope.updateCabinetInfoByID({id:1,status:'offline'}).status,200);
  assert.equal(f.scope.addErrorLog(old).success,true);
  assert.equal(f.alarms().length,1);
  assert.equal(f.manual.length,0);
  assert.equal(f.scope.addErrorLog({...old, reason:'其他告警'}).success,true);
  assert.equal(f.manual.length,1);
  f.db.exec("UPDATE SystemExceptionRecords SET time='2020-01-01 01:00:00'");
  assert.equal(f.scope.addErrorLog(old).success,true);
  assert.equal(f.manual.length,2);
});
