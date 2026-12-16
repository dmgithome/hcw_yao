// 上架单和退库单定时更新（仅诺浦视图模式）
// 数据来源：SPD MySQL 视图，通过 db.js 直连查询


// 防重入标志
var __pendingInboundRunning = false;
var __returnOrderRunning = false;

function spdUtilsCall(fnName) {
  var args = Array.prototype.slice.call(arguments, 1);
  try {
    var utils = Process("scripts.hv3.spd.utils");
    if (utils && typeof utils[fnName] === "function") {
      return utils[fnName].apply(utils, args);
    }
  } catch (e) {
    // ignore
  }
  return Process.apply(null, ["scripts.hv3.spd.utils." + fnName].concat(args));
}

// ============================================================
// 定时任务入口：待上架单
// ============================================================

function updatePendingInbound() {
  if (__pendingInboundRunning) {
    console.warn("spdPendingOrder.updatePendingInbound: 上一次任务未结束，跳过本次执行");
    return false;
  }

  __pendingInboundRunning = true;
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", { limit: 1 })[0];
    if (!systemSetting) return;

    const interval = systemSetting.pendingTime;
    if (!interval) return;

    var cursor = spdUtilsCall("getCursorConfig", "lastupdatependingorderdate");
    let lastTime = cursor ? cursor.value : null;
    if (!lastTime) {
      lastTime = spdUtilsCall("getViewBeginTime");
    }
    if (!lastTime) {
      console.log("未初始化视图开始时间，跳过上架更新");
      return false;
    }

    if (!spdUtilsCall("shouldUpdate", "pending", interval)) {
      console.log("没有到更新时间");
      return false;
    }

    log.Info("更新上架单时间到，开始更新");
    const queryBegin = spdUtilsCall("getQueryBegin", lastTime, 5);
    const result=Process("scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder",queryBegin);
    if(!result || result.status!==200) throw new Error("待上架同步失败");
    log.Info("待上架单更新完成");

  } catch (e) {
    console.warn("上架单更新时报错:" + e.message);
    log.Error("上架单更新时报错:" + e.message);
  } finally {
    __pendingInboundRunning = false;
  }
}

// ============================================================
// 定时任务入口：退库单
// ============================================================

function updateReturn() {
  if (__returnOrderRunning) {
    console.warn("spdPendingOrder.updateReturn: 上一次任务未结束，跳过本次执行");
    return false;
  }

  __returnOrderRunning = true;
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", { limit: 1 })[0];
    if (!systemSetting) return;

    const interval = systemSetting.pendingTime;
    if (!interval) return;

    var cursor = spdUtilsCall("getCursorConfig", "last_update_pending_return_order_date");
    let lastTime = cursor ? cursor.value : null;
    if (!lastTime) {
      lastTime = spdUtilsCall("getViewBeginTime");
    }
    if (!lastTime) {
      console.log("未初始化视图开始时间，跳过退库更新");
      return false;
    }

    if (!spdUtilsCall("shouldUpdate", "return", interval)) {
      console.log("没有到更新时间");
      return false;
    }

    log.Info("更新退库单时间到，开始更新");
    const queryBegin = spdUtilsCall("getQueryBegin", lastTime, 5);
    updateReturnOrder(queryBegin);
    log.Info("退库单更新完成");

  } catch (e) {
    console.warn("退库单更新时报错:" + e.message);
    log.Error("退库单更新时报错:" + e.message);
  } finally {
    __returnOrderRunning = false;
  }
}

// ============================================================
// 兼容旧入口（同时更新上架和退库）
// ============================================================

function update() {
  updatePendingInbound();
  updateReturn();
}

// ============================================================
// 退库单更新（从视图获取）
// ============================================================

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
    // Keep normalization in the batch; a separate Yao call per RFID is expensive.
    const at=String(row.eventTime||row.createTime||"").replace("T"," ").slice(0,19);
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
  const started=Date.now();
  const data=normalizeSource(rows,direction);
  const db=new Query("default");
  const result={count:0,held:0,list:[]};
  for (const doc of data.docs) {
    spdUtilsCall("runBusySafe","INSERT INTO legacy_source(kind,doc) VALUES(?,?)",[direction,stableSource(doc)]);
    const blocked=db.Get({sql:{stmt:"SELECT 1 AS flag FROM legacy_spd_inbox WHERE kind=? AND order_no=? AND reason<>'' LIMIT 1",
      args:[direction,doc.no]}});
    if(blocked.length) result.held+=doc.items.length;
    else {
      result.count+=doc.items.length;
      result.list=result.list.concat(doc.items.slice(0,200-result.list.length));
    }
  }
  if(data.last) spdUtilsCall("advanceCursor",direction==="in"?"lastupdatependingorderdate":"last_update_pending_return_order_date",data.last);
  log.Info("%v","SPD "+direction+" orders="+data.docs.length+" rows="+rows.length+" apply_ms="+(Date.now()-started));
  if(result.held) log.Warn("%v","SPD 存在待核对的单据行："+result.held);
  return result;
}

function TxApplyPendingInbound(payload) {return applySource(payload.rows,"in");}
function TxApplyReturn(payload) {return applySource(payload.items,"out");}
function updateReturnOrder(startDate) {
  const cursor=spdUtilsCall("getCursorConfig","last_update_pending_return_order_date");
  const since=startDate || spdUtilsCall("getQueryBegin",cursor.value||spdUtilsCall("getViewBeginTime"),5);
  if (!since) throw new Error("未设置退库同步开始时间");
  const lock=spdUtilsCall("claimJob","return");
  if (!lock) throw new Error("退库同步正在运行");
  let success=false;
  try {
    const rows=Process("scripts.hv3.connect_db.db.getPendingReturnLines",since);
    if (!spdUtilsCall("ownsJob",lock)) throw new Error("退库任务已失效");
    log.Info("%v","SPD return read_ms="+(Date.now()-lock.start));
    const result=TxApplyReturn({items:rows});
    success=true;
    return result;
  } finally { spdUtilsCall("finishJob",lock,success); }
}
