// 系统设置相关逻辑方法

// 获取系统设置信息
function getSystemSettings() {
  try {
    // 从模型获取系统设置数据（默认ID为1）
    const data = Process("models.hv3.setting.system.Get", {})[0];

    // 返回标准化响应
    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取系统设置信息失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 更新系统设置信息
function updateSystemSettings(params) {
  try {
    //检查所有参数是否存在
    if (!params) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    let { noOperationExitLoginWaitTime, inventoryCountingTime, inventoryCountingCycle, consumeRecord, pendingTim, dictionaryInterval } = params;
    // 判断输入参数格式是否正确,数字是否超出范围，是否为整数 
    // noOperationExitLoginWaitTime 单位是秒，最大值是1小时
    if (noOperationExitLoginWaitTime !== undefined && (isNaN(noOperationExitLoginWaitTime) || noOperationExitLoginWaitTime < 0 || noOperationExitLoginWaitTime > 10800)) {
      return Process("scripts.return.Error", null, 400, "无操作时退出登录等待时长参数格式不正确，请输入0-10800之间的整数");
    }
    // inventoryCountingTime 最大不能超过20秒
    if (inventoryCountingTime !== undefined && (isNaN(inventoryCountingTime) || inventoryCountingTime < 0 || inventoryCountingTime > 20)) {
      return Process("scripts.return.Error", null, 400, "盘点时间参数格式不正确，请输入0-20之间的整数");
    }
    // inventoryCountingCycle 最大不能超过20轮
    if (inventoryCountingCycle !== undefined && (isNaN(inventoryCountingCycle) || inventoryCountingCycle < 0 || inventoryCountingCycle > 20)) {
      return Process("scripts.return.Error", null, 400, "盘点周期参数格式不正确，请输入0-20之间的整数");
    }
    // consumeRecord n<1440
    if (consumeRecord !== undefined && (isNaN(consumeRecord) || consumeRecord < 0 || consumeRecord > 1440)) {
      return Process("scripts.return.Error", null, 400, "获取消耗单记录的间隔格式不正确，请输入0-1440之间的整数");
    }
    // pendingTim n<1440
    if (pendingTim !== undefined && (isNaN(pendingTim) || pendingTim < 0 || pendingTim > 1440)) {
      return Process("scripts.return.Error", null, 400, "获取待上架信息的间隔参数格式不正确，请输入0-1440之间的整数");
    }

    const id = Process("models.hv3.setting.system.Get", {})[0]?.id;
    params.id = id;
    Process("models.hv3.setting.system.save", params);
    log.Info("更新系统设置成功", params);
    // 返回标准化成功响应
    return Process("scripts.return.Success", "系统设置成功", "请求成功");
  } catch (e) {
    log.Error("%v", "更新系统设置失败:" + e.message);
    return Process("scripts.return.Error", null, 404, `异常:${e.message}`);
  }
}

// 新增：调用 updateSystemSettings 的测试方法
function testUpdateSystemSettings() {
  // 定义完整参数对象
  const systemParams = {
    "cameraDirection": "up",
    "consumeRecord": 60,
    "dictionaryInterval": 10,
    "dictionaryTime": "02:00",
    "expiryStatusTime": "03:00",
    "fullInventoryMode": "scanner",
    "homepageOpenButton": true,
    "id": 1,
    "imageDirection": "up",
    "inventoryCountingCycle": 1,
    "inventoryCountingMethod": "scanner",
    "inventoryCountingTime": 6,
    "isEnableInStationMessage": true,
    "isEnableScheduledRestart": false,
    "isShowHighFrequencyInventoryConfirm": false,
    "loginDefaultOpen": true,
    "noOperationExitLoginWaitTime": 1000,
    "pendingTime": 120,
    "previousDayTakeConfirm": true,
    "reportCabinetDataInterval": 0,
    "restartTime": "00:00",
    "spdinterfaceType": 1,
    "systemApplicationScene": "lowValueCabinet",
    "systemExitLoginDisplayPage": "homepage",
    "systemLoginMethods": [
        "vein",
        "nfc",
        "face"
    ],
    "systemName": "",
    "takeOrReturnConfirmTime": "04:00",
    "takeReturnPage": "scantakeReturn",
    "veinDetectionInterval": 1000
};

  try {
    // 调用系统设置更新方法
    const result = updateSystemSettings(systemParams);
    
    // 打印调用结果
    log.Info("系统设置更新结果:", result);
    return Process("scripts.return.Success", result, "测试调用成功");
  } catch (e) {
    log.Error("测试调用失败:", e.message);
    return Process("scripts.return.Error", null, 500, `测试调用异常:${e.message}`);
  }
}

// 读取视图获取开启时间（sysconfig.view_fetch_begin_time）
function getViewFetchBeginTime() {
  try {
    const rec = Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: "view_fetch_begin_time" }], limit: 1 })[0];
    const value = rec?.value || '';
    return Process("scripts.return.Success", { value }, "请求成功");
  } catch (e) {
    log.Error("%v", "获取视图获取开启时间失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 设置视图获取开启时间（支持 yyyy-MM-dd 或 yyyy-MM-dd HH:mm:ss）
function setViewFetchBeginTime(params) {
  try {
    const enabled = params?.enabled;
    const value = params?.value;
    if (enabled === false) {
      const existed = Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: "view_fetch_begin_time" }], limit: 1 })[0];
      if (existed?.id) {
        Process("models.hv3.setting.sysconfig.save", { id: existed.id, name: 'view_fetch_begin_time', value: '' });
      } else {
        Process("models.hv3.setting.sysconfig.create", { name: 'view_fetch_begin_time', value: '', remark: '视图数据抓取的统一开始时间' });
      }
      return Process("scripts.return.Success", { value: '' }, "设置成功");
    }
    if (!value || typeof value !== 'string') {
      return Process("scripts.return.Error", null, 400, "缺少或非法的 value");
    }
    const ok = /^(\d{4}-\d{2}-\d{2})( [0-9]{2}:[0-9]{2}:[0-9]{2})?$/.test(value) || /T\d{2}:\d{2}:\d{2}/.test(value);
    if (!ok) {
      return Process("scripts.return.Error", null, 400, "时间格式不正确，需 yyyy-MM-dd 或 yyyy-MM-dd HH:mm:ss");
    }
    const existed = Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: "view_fetch_begin_time" }], limit: 1 })[0];
    if (existed?.id) {
      Process("models.hv3.setting.sysconfig.save", { id: existed.id, name: 'view_fetch_begin_time', value });
    } else {
      Process("models.hv3.setting.sysconfig.create", { name: 'view_fetch_begin_time', value, remark: '视图数据抓取的统一开始时间' });
    }
    return Process("scripts.return.Success", { value }, "设置成功");
  } catch (e) {
    log.Error("%v", "设置视图获取开启时间失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 获取视图游标时间（统一起点 + 三类游标）
function getViewCursors() {
  try {
    const getCfg = (name) => (Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: name }], limit: 1 })[0]?.value) || '';
    const beginTime = getCfg('view_fetch_begin_time');
    const pending = getCfg('lastupdatependingorderdate');
    const ret = getCfg('last_update_pending_return_order_date');
    const consume = getCfg('lastupdateconsumedate');
    return Process("scripts.return.Success", { beginTime, pending, return: ret, consume }, "请求成功");
  } catch(e) {
    log.Error("%v", "获取视图游标时间失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 立即触发一次视图拉取
// params: { types?: ['pending','return','consume'], from?: string }
function triggerViewFetch(params){
  try {
    const types = Array.isArray(params?.types) && params.types.length>0 ? params.types : ['pending','return','consume'];
    const fromOverride = params?.from || '';

    const cfgRec = (name) => Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: name }], limit: 1 })[0];
    const getCfg = (name) => cfgRec(name)?.value || '';
    const beginTime = getCfg('view_fetch_begin_time');
    if (!beginTime && !fromOverride){
      return Process("scripts.return.Error", null, 400, "未设置视图获取统一开始时间，请先在系统设置中配置");
    }

    const sysId = (name) => cfgRec(name)?.id;
    const LOOKBACK_MINUTES = 5;

    const norm = normalizeTimeString;
    const back = subtractMinutesString;
    const effStart = (cursor)=> norm((fromOverride || cursor || beginTime));

    const result = { queryBegin: {}, items: {} };

    // 待上架
    if (types.includes('pending')){
      const cursor = getCfg('lastupdatependingorderdate');
      const start = effStart(cursor);
      if (!start){ result.items.pending = { error: '缺少起始时间' }; } else {
        const queryBegin = back(start, LOOKBACK_MINUTES);
        result.queryBegin.pending = queryBegin;
        // 拉取 + 规范化 + 去重
        let rows = Process("scripts.hv3.connect_db.db.getPendingInboundOrder", queryBegin) || [];
        const seen = new Set();
        rows = rows
          .map(it => ({ ...it, eventTime: norm(it.eventTime || it.createTime) }))
          .filter(it => it.rfid && String(it.rfid).trim() && it.orderNo && it.eventTime)
          .filter(it => { const key = `${it.orderNo}|${it.rfid}`; if (seen.has(key)) return false; seen.add(key); return true; });
        // 推进事务
        const payload = { rows, sysconfigId: sysId('lastupdatependingorderdate'), sysconfigName: 'lastupdatependingorderdate' };
        Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.schedules.spdPendingOrder.TxApplyPendingInbound', payload);
        // 返回前端展示用（限制条目以免过大）
        result.items.pending = { count: rows.length, list: rows.slice(0, 200) };
      }
    }

    // 待退库
    if (types.includes('return')){
      const cursor = getCfg('last_update_pending_return_order_date');
      const start = effStart(cursor);
      if (!start){ result.items.return = { error: '缺少起始时间' }; } else {
        const queryBegin = back(start, LOOKBACK_MINUTES);
        result.queryBegin.return = queryBegin;
        let res = Process("scripts.hv3.connect_db.db.getPendingReturnOrder", queryBegin) || [];
        const flat = flattenReturnRows(res);
        const payload = { items: flat, sysconfigId: sysId('last_update_pending_return_order_date'), sysconfigName: 'last_update_pending_return_order_date' };
        Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.schedules.spdPendingOrder.TxApplyReturn', payload);
        result.items.return = { count: flat.length, list: flat.slice(0, 200) };
      }
    }

    // 待消耗
    if (types.includes('consume')){
      const cursor = getCfg('lastupdateconsumedate');
      const start = effStart(cursor);
      if (!start){ result.items.consume = { error: '缺少起始时间' }; } else {
        const queryBegin = back(start, LOOKBACK_MINUTES);
        result.queryBegin.consume = queryBegin;
        const ret = Process('scripts.hv3.schedules.consume.TriggerOnce', queryBegin);
        result.items.consume = ret?.data || { count: 0, list: [] };
      }
    }

    return Process("scripts.return.Success", result, "触发完成");
  } catch(e){
    log.Error("%v", "立即触发视图拉取失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// —— 本地轻量工具 ——
function normalizeTimeString(str) {
  if (!str) return str;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) return String(str).substring(0, 19);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    const s = String(str).replace('T',' ');
    return s.replace(/Z|([+\-]\d{2}:\d{2})$/,'').substring(0,19);
  }
  return String(str);
}
function pad2(n){ return (n<10?'0':'')+n }
function prevDate(Y,Mo,D){ D-=1; if(D>=1) return {Y,Mo,D}; Mo-=1; if(Mo>=1) return {Y,Mo,D:daysInMonth(Y,Mo)}; Y-=1; Mo=12; return {Y,Mo,D:31} }
function daysInMonth(Y,Mo){ const isLeap=(Y%4===0&&Y%100!==0)||(Y%400===0); return [0,31,(isLeap?29:28),31,30,31,30,31,31,30,31,30,31][Mo] }
function subtractMinutesString(ts, minutes){
  if(!ts||minutes<=0) return ts;
  const m=/^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2})$/.exec(ts);
  if(!m) return ts;
  let Y=parseInt(m[1],10), Mo=parseInt(m[2],10), D=parseInt(m[3],10);
  let H=parseInt(m[4],10), Mi=parseInt(m[5],10), S=parseInt(m[6],10);
  let total=H*60+Mi-minutes;
  while(total<0){ total+=24*60; const p=prevDate(Y,Mo,D); Y=p.Y; Mo=p.Mo; D=p.D; }
  H=Math.floor(total/60); Mi=total%60;
  return `${Y}-${pad2(Mo)}-${pad2(D)} ${pad2(H)}:${pad2(Mi)}:${pad2(S)}`
}
function flattenReturnRows(rows){
  const items=[];
  for(const r of (rows||[])){
    let arr=[];
    try {
      if (Array.isArray(r?.rfids)) {
        arr = r.rfids;
      } else if (r?.rfids != null) {
        arr = JSON.parse(String(r.rfids));
      }
      if (!Array.isArray(arr)) arr = [];
    } catch (_) { arr = []; }
    const ts = normalizeTimeString(r?.eventTime || r?.createTime);
    for(const rf of arr){ if (rf) items.push({ orderNo: r.orderNo, rfid: rf, eventTime: ts }); }
  }
  return items;
}
