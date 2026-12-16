const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/hv3/stock/gate.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function fixture(rows) {
  const calls = [];
  const scope = vm.createContext({
    Process(operation, options) {
      calls.push(plain({operation, options}));
      if (rows instanceof Error) throw rows;
      return rows;
    }
  });
  vm.runInContext(source, scope);
  return {calls, lookup: body => plain(scope.lookup(body))};
}

test('免登录只按扫描标签查询状态，不返回库存明细、用户或凭证', () => {
  const {lookup, calls} = fixture([
    {rfid:'004', status:'usedReturn'},
    {rfid:'002', status:'taken', userId:33},
    {rfid:'003', status:'consumed'},
    {rfid:'001', status:'inStock', price:999, name:'private'}
  ]);
  const tags = ['001','002','003','004','005'];
  const result = lookup({dataList:[...tags,'001']});
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, {
    inStockList:[{rfid:'001'}], takenList:[{rfid:'002'}], consumedList:[{rfid:'003'}],
    usedReturnList:[{rfid:'004'}], notInStockList:['005']
  });
  assert.deepEqual(calls, [{
    operation:'models.hv3.stock.inventory.Get',
    options:{select:['rfid','status'], wheres:[{column:'rfid',op:'in',value:tags}], limit:5}
  }]);
});

test('空请求、附加条件、非字符串、非法长度和超量请求不读库存', () => {
  const {lookup, calls} = fixture([]);
  for (const payload of [null, {}, {dataList:'01'}, {dataList:['001'], limit:10},
      ...[[],[0],[null],[''],['A B'],['A\n'],['a'.repeat(256)],Array(501).fill('a')].map(dataList => ({dataList}))]) {
    assert.equal(lookup(payload).status,400);
  }
  assert.equal(calls.length, 0);
});

test('500 个不同的 RFID 全部按原值分类', () => {
  const tags = Array.from({length:500}, (_,i) => '0'+i);
  const {lookup, calls} = fixture([]);
  const result = lookup({dataList:tags});
  assert.equal(result.status,200);
  assert.deepEqual(result.data.notInStockList,tags);
  assert.equal(calls.length,1);
  assert.equal(calls[0].options.limit,500);
});

test('读取异常、状态异常及错行不会被判为未入库', () => {
  const a = {rfid:'A',status:'taken'};
  for (const rows of [null, new Error('private'), [a,a], [a,{rfid:'X',status:'taken'}], [{rfid:'A',status:'other'}]]) {
    const result = fixture(rows).lookup({dataList:['A','B']});
    assert.equal(result.status,503);
    assert.equal(result.data,null);
    assert.doesNotMatch(result.message,/private/);
  }
});
