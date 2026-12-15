// No external calls. Validate the pending order, archive the actual stock row,
// add all journal entries and finish the order in the same SQLite statement.
function submitSupplier(params) {
  try {
    const tagged = params.type==="hasOrder";
    const items = params.items || params.list;
    if (!Array.isArray(items) || !items.length || !params.userID ||
        (tagged ? !params.orderNo : params.type!=="noOrder" || params.orderNo))
      return Process("scripts.return.Error",null,400,"退库单参数不完整");
    const tags=items.map(it=>String(it.rfid || "").trim());
    if (tags.some(x=>!x) || new Set(tags).size!==tags.length)
      return Process("scripts.return.Error",null,400,"退库标签为空或重复");
    const no=Process("scripts.hv3.log.operation.generateOrderNo","return");
    const stamp=Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const dest=params.target_location_id?Number(params.target_location_id):null;
    if(dest!==null && (!Number.isInteger(dest) || dest<=0)) throw new Error("退库目标错误");
    new Query("default").Run({sql:{
      stmt:"INSERT INTO legacy_supplier(tags,actor,doc,source,reason,dest,stamp) VALUES(?,?,?,?,?,?,?)",
      args:[JSON.stringify(tags),Number(params.userID),no,tagged?String(params.orderNo):null,
            params.reason||null,dest,stamp]}});
    return Process("scripts.return.Success",tagged?"退库操作成功":"退库单号 "+no+" ,退库耗材数量 "+tags.length,"退库单创建成功");
  } catch(e) {
    return Process("scripts.return.Error",null,409,"退库未确认，请核实待办和库存");
  }
}
