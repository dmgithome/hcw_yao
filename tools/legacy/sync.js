// Process each source order as one unit. Never silently skip a failed row.
// Persist unverifiable input separately, including the other lines of a partial order.
function normalizeSource(rows, direction) {
  if (!Array.isArray(rows)) throw new Error("SPD 返回格式异常，未推进同步时间");
  const groups=new Map();
  let last="";
  const text=s=>s==null?"":String(s).trim();
  for(const item of rows) {
    const row=item||{};
    const no=text(row.orderNo), tag=text(row.rfid);
    const at=String(spdUtilsCall("normalizeTimeString",row.eventTime||row.createTime)||"");
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) ||
        !Number.isFinite(Date.parse(at.replace(" ","T")+"Z")) ||
        new Date(at.replace(" ","T")+"Z").toISOString().slice(0,19).replace("T"," ")!==at)
      throw new Error("SPD 时间无效，未推进同步时间");
    if (last<at) last=at;
    if(!groups.has(no)) groups.set(no,{no,at,reason:"",items:[],seen:new Map()});
    const group=groups.get(no);
    if(group.at<at) group.at=at;
    const x=Object.assign({},row,{orderNo:no,rfid:tag,eventTime:at,code:text(row.code),batch:text(row.batch),
      unit:text(row.unit),quantity:Number(row.quantity)});
    const signature=JSON.stringify([x.code,x.batch,x.unit,x.quantity,row.productionDate,row.expiryDate,row.rpCodeTo]);
    if(!no || !tag) group.reason="缺单号或标签";
    else if(!x.code || !x.unit || !Number.isSafeInteger(x.quantity) || x.quantity<=0 ||
        (direction==="in" && (!text(x.name)||!x.productionDate||!x.expiryDate)))
      group.reason="缺少商品信息或数量无效";
    else if(group.seen.has(tag) && group.seen.get(tag)!==signature) group.reason="同一标签明细冲突";
    group.seen.set(tag,signature);
    group.items.push(x);
  }
  const docs=[];
  for(const g of groups.values()) {
    delete g.seen;
    if (g.reason) {
      // Keep all raw members including blank and repeated rows for review.
      g.source=rows.filter(r=>text(r && r.orderNo)===g.no);
    } else {
      const byTag=new Map();
      for(const r of g.items) byTag.set(r.rfid,r);
      g.items=Array.from(byTag.values());
    }
    docs.push(g);
  }
  return {docs,last};
}

// Yao transports maps through Go and does not preserve key order.
function stableSource(doc) {
  return JSON.stringify(doc,(key,value)=>{
    if (!value || typeof value!=="object" || Array.isArray(value)) return value;
    const sorted=Object.create(null);
    Object.keys(value).sort().forEach(k=>{sorted[k]=value[k];});
    return sorted;
  });
}

function applySource(rows, direction) {
  const data=normalizeSource(rows,direction);
  const db=new Query("default");
  const result={count:0,held:0,list:[]};
  for (const doc of data.docs) {
    db.Run({sql:{stmt:"INSERT INTO legacy_source(kind,doc) VALUES(?,?)",args:[direction,stableSource(doc)]}});
    const blocked=db.Get({sql:{stmt:"SELECT 1 AS flag FROM legacy_spd_inbox WHERE kind=? AND order_no=? AND reason<>'' LIMIT 1",
      args:[direction,doc.no]}});
    if(blocked.length) result.held+=doc.items.length;
    else {
      result.count+=doc.items.length;
      result.list=result.list.concat(doc.items.slice(0,200-result.list.length));
    }
  }
  if(data.last) spdUtilsCall("advanceCursor",direction==="in"?"lastupdatependingorderdate":"last_update_pending_return_order_date",data.last);
  if(result.held) log.Warn("%v","SPD 存在待核对的单据行："+result.held);
  return result;
}

function TxApplyPendingInbound(payload) {return applySource(payload.rows,"in");}
function TxApplyReturn(payload) {return applySource(payload.items,"out");}
function updateReturnOrder(startDate) {
  const cursor=spdUtilsCall("getCursorConfig","last_update_pending_return_order_date");
  const since=startDate || spdUtilsCall("getQueryBegin",cursor.value||spdUtilsCall("getViewBeginTime"),5);
  if (!since) throw new Error("未设置退库同步开始时间");
  const rows=Process("scripts.hv3.connect_db.db.getPendingReturnLines",since);
  return TxApplyReturn({items:rows});
}
