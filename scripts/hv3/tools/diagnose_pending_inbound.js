// 诊断 pendingInboundOrder 重复数据的辅助脚本（只读查询，不做删除）

function listDupByOrderNos(orderNos) {
  try {
    if (!Array.isArray(orderNos) || orderNos.length === 0) {
      return Process('scripts.return.Error', null, 400, '请传入非空的订单号数组');
    }
    const query = new Query('default');
    const result = [];
    orderNos.forEach((no) => {
      const rows = query.Get({
        sql: {
          stmt: 'SELECT orderNo, rfid, COUNT(*) as cnt FROM pendingInboundOrder WHERE orderNo = ? GROUP BY orderNo, rfid HAVING COUNT(*) > 1',
          args: [no]
        }
      }) || [];
      if (rows.length > 0) {
        // 附带样例ID，便于后续人工确认
        rows.forEach(r => {
          const sample = query.Get({
            sql: { stmt: 'SELECT id FROM pendingInboundOrder WHERE orderNo = ? AND rfid = ? ORDER BY id ASC', args: [r.orderNo, r.rfid] }
          }) || [];
          result.push({ orderNo: r.orderNo, rfid: r.rfid, count: r.cnt, ids: sample.map(s => s.id) });
        });
      }
    });
    return Process('scripts.return.Success', result, '重复分组统计完成');
  } catch (e) {
    log.Error('%v', 'listDupByOrderNos failed: ' + e.message);
    return Process('scripts.return.Error', null, 500, '异常:' + e.message);
  }
}

// 生成（不执行）去重SQL示例，按不同方言给出参考
function genCleanupSQL(orderNos) {
  if (!Array.isArray(orderNos) || orderNos.length === 0) {
    return Process('scripts.return.Error', null, 400, '请传入非空的订单号数组');
  }
  const inList = orderNos.map(no => `'${String(no).replace(/'/g, "''")}'`).join(',');
  const mysql8 = `-- MySQL 8+
WITH d AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY orderNo, rfid ORDER BY id) AS rn
  FROM pendingInboundOrder
  WHERE orderNo IN (${inList})
)
DELETE FROM pendingInboundOrder WHERE id IN (SELECT id FROM d WHERE rn > 1);
`;
  const mysql57 = `-- MySQL 5.7 及以下（自连接删除）
DELETE p1 FROM pendingInboundOrder p1
JOIN pendingInboundOrder p2
  ON p1.orderNo = p2.orderNo AND p1.rfid = p2.rfid AND p1.id > p2.id
WHERE p1.orderNo IN (${inList});
`;
  const sqlite = `-- SQLite（需要 3.25+ 支持窗口函数）
WITH d AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY orderNo, rfid ORDER BY id) AS rn
  FROM pendingInboundOrder
  WHERE orderNo IN (${inList})
)
DELETE FROM pendingInboundOrder WHERE id IN (SELECT id FROM d WHERE rn > 1);
`;
  return Process('scripts.return.Success', { mysql8, mysql57, sqlite }, '去重SQL示例已生成（仅示例，不自动执行）');
}

