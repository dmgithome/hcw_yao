function markCanceled(tasks) {
  const canceled=tasks.filter(t=>t.status==="canceled");
  if (!canceled.length) return;
  const rows=new Query("default").Get({sql:{
    stmt:"SELECT taskId AS tid,count(snapshotStatus) AS n,count(DISTINCT CASE WHEN snapshotStatus IS NOT NULL THEN rfid END) AS u "+
      "FROM inventory_task_detail WHERE deleted_at IS NULL AND taskId IN (SELECT value FROM json_each(?)) GROUP BY taskId",
    args:[JSON.stringify(canceled.map(t=>t.taskId))]}})||[];
  const lookup=new Map(rows.map(r=>[r.tid,r]));
  for(const t of canceled) {
    const row=lookup.get(t.taskId)||{n:0,u:0};
    t.snapshotComplete=Number(row.n)===Number(t.plannedCount) && Number(row.u)===Number(row.n);
    // Cancellation is final even when an old task lost its planned labels.
    t.requiresReview=false;
    if (!t.snapshotComplete) {
      t.missingCount=null;
      t.surplusCount=null;
    }
    t.countNote=t.snapshotComplete?"已作废，不计盘盈盘亏":"已作废，计划明细缺失，不计盘盈盘亏";
  }
}
