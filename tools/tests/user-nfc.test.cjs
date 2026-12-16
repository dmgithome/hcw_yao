const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const encoded = card => Buffer.from(card, 'utf8').toString('base64');
const legacy = card => createHash('sha1').update(card).digest('hex');
const model = 'models.hv3.nfc.nfc_card_recognition_data.';

function fixture(cards = []) {
  const users = cards.map((cardNumber, i) => ({
    id: i + 1,
    nfc: cardNumber == null ? null : { id: 10 + i, userId: i + 1, cardNumber }
  }));
  const bindings = users.map(user => user.nfc).filter(Boolean);
  const scope = vm.createContext({
    log: {Error() {}},
    Process(operation, value, arg, extra) {
      switch (operation) {
        case 'scripts.return.Success': return { status: 200, data: value };
        case 'scripts.return.Error': return { status: arg, message: extra };
        case 'encoding.base64.Encode': return encoded(value);
        case 'encoding.base64.Decode':
          if (value === 'FAIL' || typeof value !== 'string' || value.length % 4 !== 0) {
            throw new Error('Base64 decode error');
          }
          return Buffer.from(value, 'base64').toString();
        case 'yao.crypto.hash':
          assert.equal(value, 'SHA1');
          return legacy(arg);
        case 'models.admin.user.Paginate': return {
          page: arg, pagesize: extra, total: users.length, data: users.slice((arg - 1) * extra, arg * extra)
        };
        case model + 'Get':
          return bindings.filter(item => value.wheres.every(where => where.op === 'in'
            ? where.value.includes(item[where.column]) : item[where.column] === where.value));
        case model + 'Create':
          bindings.push({id: 100 + bindings.length, ...value});
          return bindings.at(-1).id;
        case model + 'Update': {
          const row = bindings.find(item => item.id === value);
          assert.ok(row);
          Object.assign(row, arg);
          return 1;
        }
        default: throw new Error('Unexpected operation ' + operation);
      }
    }
  });
  for (const file of ['user.js', 'nfc.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../scripts/hv3/user', file), 'utf8'), scope);
  }
  return {scope, bindings};
}

test('一页同时含有正常卡、旧换卡明文、未绑卡和无法解码的记录时，保留分页和原绑定', () => {
  const {scope, bindings} = fixture([encoded('0000000001'), '0000000002', null, 'FAIL', 'a!', legacy('test'), '/w==']);
  const snapshot = structuredClone(bindings);
  const result = scope.getUserList(1, 10, '', '');
  assert.equal(result.status, 200);
  assert.equal(result.data.total, 7);
  const rows = Array.from(result.data.items, user => [user.nfc.id, user.nfc.cardNumber]);
  assert.deepEqual(rows, [[10, '0000000001'], [11, '0000000002'], [null, null], [13, null], [14, null], [15, null], [16, null]]);
  assert.deepEqual(bindings, snapshot);
});

test('新绑与两种换卡调用均保存同一格式，回读保留前导零', () => {
  const {scope, bindings} = fixture(['0000000123']);
  assert.equal(scope.registerNfcInfo({userId: 2, cardNumber: '0000000022'}).status, 200);
  assert.equal(bindings[1].cardNumber, encoded('0000000022'));
  assert.equal(scope.registerNfcInfo({id: 10, userId: 1, cardNumber: '0000000033'}).status, 200);
  assert.equal(bindings[0].cardNumber, encoded('0000000033'));
  assert.equal(scope.getUserList(1, 10).data.items[0].nfc.cardNumber, '0000000033');
  assert.equal(scope.updateNfcInfoByUserID({userID: 1, nfcID: 10, cardNumber: '0000000044'}).status, 200);
  assert.equal(bindings[0].cardNumber, encoded('0000000044'));
});

test('重复卡、同一用户多绑、换卡记录不匹配或输入为空时拒绝写入', () => {
  const {scope, bindings} = fixture([encoded('0000000001'), '0000000002', legacy('0000000003')]);
  const snapshot = structuredClone(bindings);
  for (const cardNumber of ['0000000001', '0000000002', '0000000003']) {
    assert.equal(scope.registerNfcInfo({userId: 4, cardNumber}).status, 409);
  }
  assert.equal(scope.registerNfcInfo({userId: 1, id: 10, cardNumber: '0000000002'}).status, 409);
  assert.equal(scope.registerNfcInfo({userId: 1, cardNumber: '0000000044'}).status, 409);
  assert.equal(scope.registerNfcInfo({userId: 1, id: 11, cardNumber: '0000000044'}).status, 409);
  assert.equal(scope.registerNfcInfo({userId: 1, id: 10, cardNumber: ' '}).status, 400);
  assert.deepEqual(bindings, snapshot);
});
