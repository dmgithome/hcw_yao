//按系统设定更新上架单和退库单
function update() {
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", {
      limit: 1,
    })[0];
    if (!systemSetting) {
      return;
    }
    const interval = systemSetting?.pendingTime;

    if (!interval) {
      return;
    }
    //获取上次更新消耗单的时间
    const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
      wheres: [{ column: "name", value: "lastupdatependingorderdate" }],
      limit: 1,
    })[0];
    let lastTime = getLastUpdateTime("lastupdatependingorderdate");
    if (!lastTime) { console.log('未初始化视图开始时间或游标，跳过上架/退库更新'); return false; }
    //判断当前时刻是否大于上次更新时间+间隔时间
    if (!isUpdateDate(lastTime, interval)) {
      console.log("没有到更新时间");
      return false;
    }
    log.Info("更新上架单和退库单时间到，开始更新");
    // 规范化与回看窗口（避免迟到漏数）
    const LOOKBACK_MINUTES = 5;
    lastTime = formatLastUpdateTime(lastTime);
    const queryBegin = subtractMinutesString(lastTime, LOOKBACK_MINUTES);
    Process(
      "scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder",
      queryBegin
    );
    log.Info("待上架单更新完成");
    log.Info("开始更新退库单");
    updateReturnOrder(queryBegin);
    log.Info("退库单更新完成");
    // sysconfig 的推进在各自事务中完成，这里不再写入服务器时间
  } catch (e) {
    console.warn("侍上架单和退库单更新时报错:" + e.message);
    log.Error("侍上架单和退库单更新时报错" + e.message);
  }
}
//获取spd的退库单（带回看，事务推进）
function updateReturnOrder(startDate) {
  try {
    /**
     * 获取时间上次获取退库单的时间
     */
    const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
      wheres: [{ column: "name", value: "last_update_pending_return_order_date" }],
      limit: 1,
    })[0];
    //判断当前时刻是否大于上次更新时间+间隔时间

    //格式化时间（入参已是回看后的起点）
    startDate = formatLastUpdateTime(startDate);
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取退库单");

    let _data = [];
    if (spdtype == 0) {
      //调用诺诺接口
      let res = Process(
        "scripts.hv3.connect_db.db.getPendingReturnOrder",
        startDate
      );
      if (res && res.length > 0) { _data = res; }
    } else {
      //调用第三方spd接口
      if (!status) {
        throw new Error("获取上架单未配置或未启用");
      }
      const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
      if (!sdCode) {
        throw new Error("未查询到智能柜绑定信息");
      }
      let params = {};
      if (startDate) {
        params = {
          beginDate: startDate,
          sdCode: sdCode
        };
      }
      const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
      if (response.code == 200) { _data = response.data; }
    }
    console.log("获取到的退库单", _data);
    if (_data?.length === 0) {
      console.log("没有需要更新的退库单");
      return;
    }
    console.log("开始更新退库单", _data);

    // 扁平化rfids（视图路径可能返回聚合）并规范事件时间
    let items = [];
    if (_data[0] && _data[0].rfids) {
      items = flattenReturnRows(_data);
    } else {
      items = (_data || []).map(it => ({
        orderNo: it.orderNo,
        rfid: it.rfid,
        eventTime: normalizeTimeString(it.eventTime || it.createTime)
      }));
    }
    if (items.length === 0) { console.log('退库单无有效条目'); return; }

    const payload = {
      items,
      sysconfigId: sysconfigObj?.id,
      sysconfigName: 'last_update_pending_return_order_date'
    };
    Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.schedules.spdPendingOrder.TxApplyReturn', payload);
    return true;
  } catch (e) {
    console.log("退库单更新执行中报错:" + e.message);
    log.Error("退库单更新执行中报错:" + e.message);
  }
}
function testadd() {
  let data = [{
    "orderNo": "TEST001",
    "name": "测试商品A",
    "code": "PROD-2025A",
    "rfid": "RFID-20250701-0001",
    "spec": "50mg/片",
    "batch": "BATCH202507",
    "productionDate": "2025-07-01T10:00:00Z",
    "expiryDate": "2026-07-01T10:00:00Z",
    "manufacturer": "测试制药厂",
    "brand": "测试品牌",
    "unit": "盒",
    "quantity": 1,
    "createTime": "2025-07-01"
  },
  {
    "orderNo": "TEST001",
    "name": "测试商品B",
    "code": "PROD-2025B",
    "rfid": "RFID-20250801-0002",
    "spec": "100ml/瓶",
    "batch": "BATCH202508",
    "productionDate": "2025-08-01T14:30:00Z",
    "expiryDate": "2026-08-01T14:30:00Z",
    "manufacturer": "示例制药公司",
    "brand": "示例品牌",
    "unit": "瓶",
    "quantity": 2,
    "createTime": "2025-08-01"
  }

  ];
  addReturnOrder(data, sysconfigObj);
}
//更新退库单
function addReturnOrder(_data, sysconfigObj) {
  log.Info("开始更新退库单");
  console.log("开始更新退库单", _data);

  // 创建单据集合变量，结构：{ orderNo: { 单据详情 } }
  const orderMap = _data.reduce((acc, item) => {
    const { orderNo, rfid, ...rest } = item;

    if (!acc[orderNo]) {
      acc[orderNo] = {
        ...rest,
        orderNo,
        rfids: new Set() // 使用Set自动去重
      };
    }

    if (rfid && rfid.trim()) {
      acc[orderNo].rfids.add(rfid);
    }

    return acc;
  }, {});

  // 转换为可序列化格式
  const orders = Object.values(orderMap).map(order => ({
    ...order,
    rfids: JSON.stringify([...order.rfids]) // 转换为JSON数组
  }));

  // 处理每个单据
  orders.forEach(order => {
    const existing = Process("models.hv3.stock.return_order.Get", {
      wheres: [{ column: "orderNo", value: order.orderNo }]
    })[0];

    if (existing) {
      // 合并已有RFID
      console.log("合并已有RFID", existing, order);
      const merged = new Set([
        ...JSON.parse(existing.rfids),
        ...JSON.parse(order.rfids)
      ]);
      Process("models.hv3.stock.return_order.Update", existing.id, {
        rfids: JSON.stringify([...merged]),
        type: "pending"
      });
    } else {
      console.log("创建退库单", order);
      Process("models.hv3.stock.return_order.Create", {
        ...order,
        type: "pending"
      });
    }
  });
  log.Info("退库单更新完成");
  console.log("退库单更新完成,更新时间");
  //记录消耗更新的时间
  const lastUpdateTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  const sysconfigConsumeId = sysconfigObj?.id;
  if (sysconfigConsumeId) {
    Process("models.hv3.setting.sysconfig.save", {
      id: sysconfigConsumeId,
      value: lastUpdateTime,
    })
  } else {
    Process("models.hv3.setting.sysconfig.create", {
      name: "last_update_pending_return_order_date",
      value: lastUpdateTime,
    })
  }
  console.log("更新消耗单时间完成");
}

//判断是否到达更新时间
function isUpdateDate(lastTime, Interval) {
  const lastUpdate = new Date(lastTime); // 假设上次更新时间
  console.log("上次更新时间", lastUpdate);
  // 计算 "上次更新时间 + 间隔 分钟"
  const nextUpdateTime = new Date(
    lastUpdate.getTime() + Interval * 60000
  );
  console.log("下次更新时间", nextUpdateTime);
  const now = new Date(); // 当前时间
  console.log("时间", now, nextUpdateTime);
  if (now < nextUpdateTime) {
    return false;
  }
  return true;
}
//格式时间
function formatLastUpdateTime(lastTime) {
  //lastTime格式是2025-07-01 03:24:02 使用正则验证，就不需要转换，如果是2025-07-01T03:24:02.862Z，需要转换成2025-07-01 03:24:02格式
  if (!(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.test(lastTime))) {
    return formatUTCTimeToLocal(lastTime); // 由于是 UTC 时间，需要转换为本地时间
  }
  return lastTime;
}
//格式化时间，把UTC格式2025-07-01T03:24:02.862Z转换成本地时区2025-07-01 03:24:02格式，自动解析成 本地时区 的时间
function formatUTCTimeToLocal(utcTimeString) {
  // 改为仅“形态标准化”：不做任何时区换算
  if (!utcTimeString) return utcTimeString;
  const s = String(utcTimeString).replace('T',' ');
  return s.replace(/Z|([+\-]\d{2}:\d{2})$/,'').substring(0,19);
}
function test() {
  const now = "2025-07-01T03:24:02.862Z"; // 当前时间（本地时区）
  let startDate = formatUTCTimeToLocal(now);
  IncrementUpdate(startDate);
}


// 新增公共方法
function getLastUpdateTime(configName) {
  const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
    wheres: [{ column: "name", value: configName }],
    limit: 1,
  })[0];

  let lastTime = sysconfigObj?.value;
  if (!lastTime) {
    // 统一视图开启时间兜底
    lastTime = Process("models.hv3.setting.sysconfig.Get", { wheres: [{ column: "name", value: "view_fetch_begin_time" }], limit: 1 })[0]?.value;
  }
  if (!lastTime) { return '' }
  return lastTime;
}

// —— 新增：待上架事务写入 + 游标推进 ——
function TxApplyPendingInbound(payload) {
  const { rows, sysconfigId, sysconfigName } = payload || {};
  if (!Array.isArray(rows) || rows.length === 0) { return true; }
  // 去重 key: orderNo|rfid，规范时间
  const seen = new Set();
  const toCreate = [];
  rows.forEach(it => {
    // 过滤空/无效数据，避免整批失败
    if (!it || !it.orderNo || !it.rfid) { log.Warn && log.Warn('TxApplyPendingInbound skip invalid row (orderNo/rfid missing)'); return; }
    const ts = normalizeTimeString(it.eventTime || it.createTime);
    if (!ts) { log.Warn && log.Warn('TxApplyPendingInbound skip invalid row (eventTime missing)'); return; }
    const key = `${it.orderNo}|${it.rfid}`;
    if (seen.has(key)) { return; }
    seen.add(key);
    toCreate.push({ row: it, ts });
  });
  if (toCreate.length === 0) return true;
  // 写入
  toCreate.forEach(({ row }) => {
    try {
      // 幂等校验：按 (orderNo, rfid) 查询是否已存在，存在则跳过创建
      const existed = Process('models.hv3.stock.pending_inbound_order.Get', {
        wheres: [
          { column: 'orderNo', value: row.orderNo },
          { column: 'rfid', value: row.rfid }
        ],
        select: ['id', 'type'],
        limit: 1
      })[0];

      if (existed) {
        // 视为幂等命中，必要时可将其状态恢复为 pending（避免重复写入）
        if (existed.type !== 'pending') {
          Process('models.hv3.stock.pending_inbound_order.Update', existed.id, { type: 'pending' });
        }
        return; // 跳过创建
      }

      const data = {
        orderNo: row.orderNo,
        name: row.name,
        rfid: row.rfid,
        spec: row.spec || '',
        batch: row.batch || '',
        code: row.code || '',
        quantity: row.quantity || 1,
        unit: row.unit || '',
        productionDate: row.productionDate || null,
        expiryDate: row.expiryDate || null,
        type: 'pending',
        consumePermission: row.consumePermission || null,
      };
      Process('models.hv3.stock.pending_inbound_order.Create', data);
    } catch (e) {
      log.Error && log.Error('%v', 'TxApplyPendingInbound create/check failed: ' + (e && e.message ? e.message : e));
    }
  });
  // 推进游标
  const maxTs = toCreate.map(x => x.ts).sort(tsCmp).at(-1);
  if (maxTs) {
    if (sysconfigId) {
      Process('models.hv3.setting.sysconfig.save', { id: sysconfigId, value: maxTs });
    } else {
      Process('models.hv3.setting.sysconfig.create', { name: sysconfigName || 'lastupdatependingorderdate', value: maxTs });
    }
  }
  return true;
}

// —— 新增：退库单事务写入 + 游标推进（扁平items） ——
function TxApplyReturn(payload) {
  const { items, sysconfigId, sysconfigName } = payload || {};
  if (!Array.isArray(items) || items.length === 0) return true;
  // 聚合到单据头
  const map = new Map();
  items.forEach(it => {
    if (!it.orderNo || !it.rfid) { throw new Error('缺少orderNo或rfid'); }
    const ts = normalizeTimeString(it.eventTime || it.createTime);
    if (!ts) { throw new Error('缺少事件时间'); }
    if (!map.has(it.orderNo)) map.set(it.orderNo, { rfids: new Set(), tsMax: ts });
    const rec = map.get(it.orderNo);
    rec.rfids.add(it.rfid);
    if (tsCmp(rec.tsMax, ts) < 0) rec.tsMax = ts;
  });
  // 写入每张单据
  for (const [orderNo, info] of map.entries()) {
    const existing = Process('models.hv3.stock.return_order.Get', { wheres: [{ column: 'orderNo', value: orderNo }], limit: 1 })[0];
    const rfidsArray = Array.from(info.rfids);
    if (existing) {
      let merged = [];
      try { merged = Array.from(new Set([ ...JSON.parse(existing.rfids || '[]'), ...rfidsArray ])); } catch { merged = rfidsArray; }
      Process('models.hv3.stock.return_order.Update', existing.id, { rfids: JSON.stringify(merged), type: 'pending' });
    } else {
      Process('models.hv3.stock.return_order.Create', { orderNo, rfids: JSON.stringify(rfidsArray), type: 'pending' });
    }
  }
  // 推进游标到所有items的最大时间
  const maxTs = items.map(x => normalizeTimeString(x.eventTime || x.createTime)).sort(tsCmp).at(-1);
  if (maxTs) {
    if (sysconfigId) {
      Process('models.hv3.setting.sysconfig.save', { id: sysconfigId, value: maxTs });
    } else {
      Process('models.hv3.setting.sysconfig.create', { name: sysconfigName || 'last_update_pending_return_order_date', value: maxTs });
    }
  }
  return true;
}

// —— 工具：字符串规范化/比较/回看 与 扁平化工具 ——
function normalizeTimeString(str) {
  if (!str) return str;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) return String(str).substring(0, 19);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    const s = String(str).replace('T',' ');
    return s.replace(/Z|([+\-]\d{2}:\d{2})$/,'').substring(0,19);
  }
  return String(str);
}
function tsCmp(a, b) { const as = String(a||''); const bs = String(b||''); if (as===bs) return 0; return as<bs?-1:1; }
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
  for(const r of rows){
    let arr=[];
    try {
      if (Array.isArray(r?.rfids)) {
        arr = r.rfids;
      } else if (r?.rfids != null) {
        arr = JSON.parse(String(r.rfids));
      }
      if (!Array.isArray(arr)) arr = [];
    } catch (e) {
      console.warn('flattenReturnRows: rfids parse failed for orderNo=', r?.orderNo, 'raw=', r?.rfids, 'err=', e?.message);
      arr = [];
    }
    const ts = normalizeTimeString(r?.eventTime || r?.createTime);
    for(const rf of arr){ if (rf) items.push({ orderNo: r.orderNo, rfid: rf, eventTime: ts }); }
  }
  return items;
}
