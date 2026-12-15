// Keep the terminal's event identity independent of mutable inventory and
// metadata. Replaying an old take after a return must return its original IDs.
function commitDoor(params,stamp) {
  const actor=Number(params.userID), cab=Number(params.cabinetID);
  const opened=params.openDoorTime, closed=params.closeDoorTime;
  const room=Number(params.operationroomId)||null;
  const batch=[], tags=new Set(), db=new Query("default");
  function add(row,kind) {
    const rfid=String(row.rfid||"").trim();
    if (!rfid || tags.has(rfid)) throw new Error("空标签或重复标签");
    tags.add(rfid);
    const expected=row.expected_current_location_id==null?null:Number(row.expected_current_location_id);
    if(expected!==null && !(expected>0)) throw new Error("期望位置无效");
    batch.push({rfid,kind,expected,dest:kind==="take"?Number(params.to_location_id):null});
  }
  (params.takeList||[]).forEach(row=>add(row,"take"));
  (params.returnList||[]).forEach(row=>add(row,"return"));
  batch.sort((a,b)=>a.rfid<b.rfid?-1:a.rfid>b.rfid?1:0);
  const key="legacy-door-"+Process("yao.crypto.hash","SHA256",JSON.stringify([actor,cab,opened,closed,room,batch]));
  function prior() {
    const rows=db.Get({sql:{
      stmt:"SELECT h.id AS rid,h.takedNum AS nt,h.returnNum AS nr,d.rfid AS tag,d.id AS did "+
        "FROM TakeAndReturnLog h JOIN TakeAndReturnLogDetail d ON d.operationRecordId=h.id "+
        "WHERE h.field1 GLOB 'legacy-door-*' AND h.field1=? ORDER BY d.id",args:[key]}})||[];
    if(!rows.length) return null;
    const links=Object.create(null);
    rows.forEach(r=>{links[r.tag]=r.did;});
    if(rows.length!==batch.length || batch.some(r=>!links[r.rfid])) throw new Error("取还回执不完整");
    return Process("scripts.return.Success",{recordId:rows[0].rid,takeCount:rows[0].nt,
      returnCount:rows[0].nr,detailIdsByRfid:links},"操作记录创建成功");
  }
  const old=prior();
  if(old) return {old:true,result:old};
  const back=batch.filter(x=>x.kind==="return");
  if (back.length) {
    const locations=new Map();
    const rows=db.Get({sql:{
      stmt:"SELECT i.rfid AS tag, i.current_location_id AS current_loc,coalesce((SELECT m.location_from_id "+
           "FROM stock_movement m INDEXED BY stock_movement_rfid_index WHERE m.rfid=i.rfid "+
           "AND m.operation_type='Take' AND m.id>coalesce((SELECT max(id) FROM stock_movement z "+
           "INDEXED BY stock_movement_rfid_index WHERE z.rfid=i.rfid AND z.operation_type='Inbound'),0) "+
           "ORDER BY m.id DESC LIMIT 1),i.current_location_id) AS dest FROM inventory i "+
           "WHERE i.rfid IN (SELECT value FROM json_each(?))",args:[JSON.stringify(back.map(x=>x.rfid))]}});
    rows.forEach(r=>locations.set(r.tag,r));
    back.forEach(r=>{
      const loc=locations.get(r.rfid);
      if (!loc || (r.expected!==null && r.expected!==Number(loc.current_loc))) throw new Error("位置不一致");
      r.expected=Number(loc.current_loc);
      r.dest=Number(loc.dest);
    });
  }
  db.Run({sql:{stmt:"INSERT INTO legacy_door(batch,actor,cab,opened,closed,room,stamp,receipt) VALUES(?,?,?,?,?,?,?,?)",
      args:[JSON.stringify(batch),actor,cab,opened,closed,room,stamp,key]}});
  const result=prior();
  if(!result) throw new Error("未能确认取还结果");
  return {old:false,result};
}
