function getReturnStockOrder(type="get") {
  try {
    if(String(type).toLowerCase()==="update") Process("scripts.hv3.schedules.spdPendingOrder.updateReturnOrder");
    const rows=new Query("default").Get({sql:{stmt:
      "SELECT h.id AS hid,h.orderNo AS doc,h.created_at AS stamp,h.destination AS dest,c.tag,c.reason,c.requested,c.units,"+
      "(SELECT json_extract(d.value,'$.unit') FROM legacy_spd_inbox b,json_each(b.body,'$.items') d "+
      "WHERE b.kind='out' AND b.order_no=h.orderNo AND b.reason='' AND json_extract(d.value,'$.rfid')=c.tag LIMIT 1) AS requested_unit,"+
      "i.id,i.name,i.code,i.spec,i.manufacturer,i.brand,i.unit,i.batch FROM returnOrder h "+
      "LEFT JOIN legacy_return_check c ON c.id=h.id LEFT JOIN inventory i ON i.id=c.inventory_id "+
      "WHERE h.type='pending' ORDER BY h.id"}})||[];
    const orders=new Map();
    for(const row of rows) {
      if(!orders.has(row.hid)) orders.set(row.hid,{orderNo:row.doc,create_At:row.stamp,warehouse:row.dest||"",
        requiresReview:false,items:[]});
      const order=orders.get(row.hid);
      if (!row.tag || row.reason) order.requiresReview=true;
      if (!row.tag) continue;
      order.items.push({rfid:row.tag,id:row.id||0,name:row.name||"未知耗材",code:row.code||"",spec:row.spec||"",
        batch:row.batch||"",brand:row.brand||"",unit:row.unit||"",manufacturer:row.manufacturer||"",
        requestedUnit:row.requested_unit||"",number:row.units==null?null:Number(row.units),requestedQuantity:row.requested==null?null:Number(row.requested),
        requiresReview:!!row.reason,reviewReason:row.reason||""});
    }
    return Process("scripts.return.Success",Array.from(orders.values()),"退库单数据获取成功");
  } catch(e) {
    return Process("scripts.return.Error",null,500,"退库单读取失败，请检查同步结果");
  }
}
