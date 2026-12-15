// Use the same quantities and labels for the stock row, detail and movement.
// A single statement also covers all cabinets in a no-order submission.
function submitInbound(groups, userID, type, target) {
  const seen = new Set();
  const docs = groups.map(g=>{
    const cab = Number(g.cabinetID);
    if (!Number.isInteger(cab) || cab<=0) throw new Error("仓库无效");
    const items = g.items.map(item=>{
      const rfid = String(item.rfid || "").trim();
      const code = String(item.code || "").trim();
      if (!rfid || !code || seen.has(rfid)) throw new Error("空标签、缺少编码或标签重复");
      seen.add(rfid);
      const values = [item.quantity,item.number,item.num].filter(v=>v!=null && v!=="").map(Number);
      const qty = values.length ? values[0] : 1;
      if (!Number.isSafeInteger(qty) || qty<=0 || values.some(x=>x!==qty))
        throw new Error("件数无效或不同字段件数不符");
      return {rfid,code,qty,orderNo:String(item.orderNo||""),price:item.price||0,unit:item.unit||"",spec:item.spec||"",name:item.name||"",
        brand:item.brand||"",manufacturer:item.manufacturer||"",batch:item.batch||"",
        dictionaryID:item.dictionaryID||0,expiryDate:item.expiryDate||"",productionDate:item.productionDate||""};
    });
    return {cab,items,no:Process("scripts.hv3.log.operation.generateOrderNo","inbound")};
  });
  const stamp = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  new Query("default").Run({sql:{
    stmt:"INSERT INTO legacy_inbound(doc,actor,loc,mode,stamp) SELECT value,?,?,?,? FROM json_each(?)",
    args:[Number(userID),Number(target),type,stamp,JSON.stringify(docs)]}});
}
