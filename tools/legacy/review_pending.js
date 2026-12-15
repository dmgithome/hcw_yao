// Do not complete orders or invent an inbound movement for direct delivery.
// Old clients can ignore the extra flag. The write guard runs again in SQLite.
function markPendingReview(rows) {
  const db=new Query("default");
  for (let offset=0;offset<rows.length;offset+=250) {
    const batch=rows.slice(offset,offset+250);
    const hits=db.Get({sql:{
      stmt:"SELECT j.value AS tag, CASE WHEN EXISTS (SELECT 1 FROM consumableLog l WHERE l.rfid=j.value) "+
        "THEN '已有消耗或退费记录' WHEN EXISTS(SELECT 1 FROM pendingInboundOrder p JOIN legacy_spd_inbox b "+
        "ON b.kind='in' AND b.order_no=p.orderNo AND b.reason<>'' WHERE p.rfid=j.value AND p.type='pending' "+
        "AND p.deleted_at IS NULL) THEN 'SPD 明细冲突' ELSE '' END AS reason FROM json_each(?) j",
      args:[JSON.stringify(batch.map(row=>String(row.rfid)))]}})||[];
    const review=new Map(hits.map(row=>[row.tag,row.reason]));
    batch.forEach(row=>{row.reviewReason=review.get(String(row.rfid))||"";row.requiresReview=!!row.reviewReason;});
  }
}
