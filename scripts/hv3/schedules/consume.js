//获取消耗单日志（优化版本：减少数据库查询，提升处理速度）
function Get() {
  try {
    // 优化：使用更精确的查询条件
    const systemSetting = Process("models.hv3.setting.system.Get", {
      select: ["consumeRecord"], // 只查询需要的字段
      limit: 1,
    })[0];
    if (!systemSetting) {
      console.log("系统设置未找到");
      return;
    }

    const consumeInterval = systemSetting.consumeRecord;
    if (!consumeInterval) {
      console.log("消耗记录间隔未设置");
      return;
    }

    // 优化：只查询需要的字段
    const consumeTimeObj = Process("models.hv3.setting.sysconfig.Get", {
      select: ["id", "value"], // 只查询需要的字段
      wheres: [{ column: "name", value: "lastupdateconsumedate" }],
      limit: 1,
    })[0];
    let lastTime = consumeTimeObj?.value;

    // 优化：时间处理逻辑
    if (!lastTime) {
      const date = new Date();
      date.setDate(date.getDate() - 7); // 减7天
      lastTime = date;
    } else {
      //判断当前时刻是否大于上次更新时间+间隔时间
      if (!isUpdateDate(lastTime, consumeInterval)) {
        console.log("没有到更新时间");
        return false;
      }
    }

    // 规范化时间字符串（不做时区换算）并应用回看窗口
    // 仅做形态处理：T->空格、截断到秒
    const LOOKBACK_MINUTES = 5; // 可按需调整
    lastTime = normalizeTimeString(lastTime);
    const queryBegin = subtractMinutesString(lastTime, LOOKBACK_MINUTES);
    log.Info(`系统设定按间隔${consumeInterval}分钟获取消耗单时间到，开始获取消耗单，上次更新时间${lastTime}`);

    // 优化：预先获取接口配置和绑定信息
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取消耗单");
    let consumableLog = [];

    if (spdtype == 0) {
      //调用诺浦接口
      console.log("使用诺浦接口获取消耗单日志");
      const res = Process("scripts.hv3.connect_db.db.getConsumableLog", queryBegin);
      if (res && res.length > 0) {
        consumableLog = res;
        console.log(`从诺浦接口获取到 ${res.length} 条消耗日志`);
      }
    } else {
      //调用第三方spd接口
      if (!status) {
        throw new Error("获取上架单未配置或未启用");
      }

      console.log("使用第三方SPD接口获取消耗单日志");
      const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
      if (!sdCode) {
        throw new Error("未查询到智能柜绑定信息");
      }

      // 优化：参数构建
      const params = lastTime ? { beginDate: queryBegin, sdCode: sdCode } : { sdCode: sdCode };
      console.log("SPD接口请求参数:", params);

      const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
      if (response && response.code == 200 && response.data) {
        consumableLog = response.data;
        console.log(`从SPD接口获取到 ${response.data.length} 条消耗日志`);
      } else {
        console.log("SPD接口返回异常:", response);
      }
    }

    // 优化：提前验证数据
    if (!consumableLog || consumableLog.length === 0) {
      console.log("没有获取到消耗日志数据");
      return "没有新的消耗日志需要处理";
    }

    console.log(`开始处理 ${consumableLog.length} 条消耗日志`);

    if (consumableLog && consumableLog.length > 0) {
      const latestTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
      const latestTimeNorm = normalizeTimeString(latestTime);

      // 优化：数据预处理和验证
      const validConsumableLog = consumableLog.filter(item =>
        item && item.rfid && (item.eventTime || item.createTime)
      );

      if (validConsumableLog.length !== consumableLog.length) {
        // 不再做兜底：任何缺少事件时间的记录直接报错，避免推进游标造成漏数
        throw new Error(`存在缺少事件时间(eventTime/createTime)的记录: 原始${consumableLog.length}条，有效${validConsumableLog.length}条`);
      }

      // 优化：使用更高效的数据转换
      const addConsumableLog = validConsumableLog.map((item) => {
        const rawTs = item.eventTime || item.createTime;
        const ts = normalizeTimeString(rawTs);
        if (!ts) {
          throw new Error(`缺少事件时间(eventTime/createTime)或格式异常, rfid=${item.rfid || ''}`);
        }
        return {
          code: item.code || '',
          rfid: item.rfid,
          creat_time: ts,
          type: item.consumeType ?? item.type ?? 0,
        }
      });

      //处理库存表中消耗商品，已消耗耗材要删除
      const handleCount = delInventoryByConsumableLog(consumableLog);

      //优化：批量去重和插入到消耗表
      if (addConsumableLog.length > 0) {
        // 收集所有需要检查的 rfid 和 creat_time 组合
        const uniqueRfids = [...new Set(addConsumableLog.map(item => item.rfid))];

        // 批量查询现有记录，避免重复插入
        let existingRecords = [];
        if (uniqueRfids.length > 0) {
          existingRecords = Process("models.hv3.log.consumable_log.Get", {
            wheres: [{ column: "rfid", value: uniqueRfids, op: "in" }]
          });
        }

        // 建立现有记录的映射表，便于快速查找
        const existingKeysSet = new Set();
        existingRecords.forEach(record => {
          const key = `${record.rfid}_${record.creat_time}`;
          existingKeysSet.add(key);
        });

        // 过滤掉已存在的记录
        const newRecords = addConsumableLog.filter(item => {
          const key = `${item.rfid}_${item.creat_time}`;
          return !existingKeysSet.has(key);
        });

        console.log(`消耗日志去重结果: 原始${addConsumableLog.length}条，去重后${newRecords.length}条`);

        // 事务内：批量/降级插入 + 推进 sysconfig 到最后成功持久化的事件时间
        if (newRecords.length > 0) {
          const insertColumns = ['code', 'rfid', 'creat_time', 'type'];
          const insertValues = newRecords.map(item => [
            item.code || '',
            item.rfid || '',
            item.creat_time || '',
            item.type || ''
          ]);

          const maxEventTime = newRecords
            .map(r => r.creat_time)
            .filter(Boolean)
            .sort(tsCmp)
            .at(-1);

          const payload = {
            insertColumns,
            insertValues,
            fallbackRows: newRecords,
            sysconfigId: consumeTimeObj?.id,
            sysconfigName: 'lastupdateconsumedate',
            sysconfigValue: maxEventTime
          };
          // 在事务中执行实际插入与推进
          Process('scripts.hv3.tx.tx.RunInTx', 'scripts.hv3.schedules.consume.TxApply', payload);
          console.log(`批量插入消耗日志完成：总共插入 ${newRecords.length} 条记录`);
        }
      }

      // sysconfig 的推进已经在事务中完成，这里不再二次写入

      console.log(
        `最后更新消耗单日志及处理库存表消耗完成，处理${handleCount},最后更新时间${latestTime}`
      );
      log.Info(
        "%v",
        `最后更新消耗单日志及处理库存表消耗完成，处理${handleCount},最后更新时间${latestTime}`
      );
      return `最后更新消耗单日志及处理库存表消耗完成，处理${handleCount},最后更新时间${latestTime}`;
    }
  } catch (e) {
    log.Error(`获取消耗单日志报错:${e.message}`);
    console.log("e:", e.message);
  }
}

// 在事务中执行：批量/降级插入 + 推进 sysconfig 到“最后成功持久化的事件时间”
function TxApply(payload) {
  const { insertColumns, insertValues, fallbackRows, sysconfigId, sysconfigName, sysconfigValue } = payload || {};

  if (!Array.isArray(insertColumns) || !Array.isArray(insertValues)) {
    throw new Error('TxApply 参数错误: insertColumns/insertValues 不能为空');
  }
  if (!sysconfigValue) {
    // 没有可推进的事件时间则不推进（但仍然允许入库）
    console.log('TxApply: 无 sysconfigValue，将仅执行入库');
  }

  const BATCH_SIZE = 1800;
  try {
    // 先尝试批量插入（分批）
    for (let i = 0; i < insertValues.length; i += BATCH_SIZE) {
      const chunk = insertValues.slice(i, i + BATCH_SIZE);
      Process('models.hv3.log.consumable_log.insert', insertColumns, chunk);
    }
  } catch (e) {
    // 批量失败则降级为单条插入；任一失败抛出以回滚事务
    console.warn('TxApply: 批量插入失败，降级为单条插入', e.message);
    if (!Array.isArray(fallbackRows)) throw e;
    fallbackRows.forEach((row) => {
      Process('models.hv3.log.consumable_log.create', row);
    });
  }

  // 推进 sysconfig：仅在有有效的事件时间时推进
  if (sysconfigValue) {
    if (sysconfigId) {
      Process('models.hv3.setting.sysconfig.Update', sysconfigId, { value: sysconfigValue });
    } else {
      Process('models.hv3.setting.sysconfig.Create', { name: sysconfigName || 'lastupdateconsumedate', value: sysconfigValue });
    }
  }
  return true;
}

// —— 工具函数：仅做字符串规范化与字典序比较，不做时区换算 ——
function normalizeTimeString(str) {
  if (!str) return str;
  // 2025-01-02 03:04:05[.SSS]
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    return String(str).substring(0, 19);
  }
  // ISO: 2025-01-02T03:04:05(.SSS)?(Z|[+\-]\d{2}:\d{2})?
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(str)) {
    try {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        const Y = d.getFullYear();
        const Mo = (d.getMonth() + 1).toString().padStart(2, '0');
        const D = d.getDate().toString().padStart(2, '0');
        const H = d.getHours().toString().padStart(2, '0');
        const Mi = d.getMinutes().toString().padStart(2, '0');
        const S = d.getSeconds().toString().padStart(2, '0');
        return `${Y}-${Mo}-${D} ${H}:${Mi}:${S}`;
      }
    } catch {}
    const s = String(str).replace('T', ' ');
    return s.replace(/Z$/, '').substring(0, 19);
  }
  return String(str);
}

function tsCmp(a, b) {
  const as = String(a || '');
  const bs = String(b || '');
  if (as === bs) return 0;
  return as < bs ? -1 : 1;
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }

// 纯字符串日期时间减分钟（不依赖 Date/时区）
function subtractMinutesString(ts, minutes) {
  if (!ts || minutes <= 0) return ts;
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2})$/.exec(ts);
  if (!m) return ts;
  let Y = parseInt(m[1], 10), Mo = parseInt(m[2], 10), D = parseInt(m[3], 10);
  let H = parseInt(m[4], 10), Mi = parseInt(m[5], 10), S = parseInt(m[6], 10);

  let total = H * 60 + Mi - minutes;
  while (total < 0) {
    // 借一天
    total += 24 * 60;
    // 前一天
    const prev = prevDate(Y, Mo, D);
    Y = prev.Y; Mo = prev.Mo; D = prev.D;
  }
  H = Math.floor(total / 60);
  Mi = total % 60;
  return `${Y}-${pad2(Mo)}-${pad2(D)} ${pad2(H)}:${pad2(Mi)}:${pad2(S)}`;
}

function prevDate(Y, Mo, D) {
  D -= 1;
  if (D >= 1) return { Y, Mo, D };
  Mo -= 1;
  if (Mo >= 1) return { Y, Mo, D: daysInMonth(Y, Mo) };
  Y -= 1; Mo = 12; return { Y, Mo, D: 31 };
}

function daysInMonth(Y, Mo) {
  const isLeap = (Y % 4 === 0 && Y % 100 !== 0) || (Y % 400 === 0);
  return [0,31,(isLeap?29:28),31,30,31,30,31,31,30,31,30,31][Mo];
}

function testconsume() {
  const data1 = {
    "consumeType": 0,
    "rfid": "RFID-20250701-0001",
    "code": "PROD-2025A",
    "createTime": "2025-07-01 10:00:00"
  };

  const data2 = {
    "consumeType": 1,
    "rfid": "RFID-20250801-0002",
    "code": "PROD-2025B",
    "createTime": "2025-08-01 14:30:00"
  };
  const consumableLog = [data1, data2];
  console.log("消耗单:" + JSON.stringify(consumableLog));
  console.log(consumableLog.length);
  if (consumableLog && consumableLog.length > 0) {
    const latestTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const addConsumableLog = consumableLog.map((item) => {
      return {
        code: item.code,
        rfid: item.rfid,
        creat_time: item.createTime,
        type: item.consumeType,
      };
    });
    //处理库存表中消耗商品，已消耗耗材要删除
    const handleCount = delInventoryByConsumableLog(consumableLog);
    //此次记录追加到本库消耗表
    addConsumableLog.forEach((item) => {
      Process("models.hv3.log.consumable_log.create", item);
    });
  }
}

// 基于消耗日志应用到库存：
// TYPE==0 消耗：inventory.status inStock -> consumed（loc 不变）；写 movement: Consume
// TYPE==1 消耗退回：inventory.status consumed -> usedReturn（loc 不变）；写 movement: ReturnUsed
function delInventoryByConsumableLog(consumableLog) {
  try {
    // 过滤并收集唯一 rfid
    const validLogs = (consumableLog || []).filter(l => l && (l.TYPE !== undefined || l.type !== undefined) && (l.RFID || l.rfid));
    if (validLogs.length === 0) return 0;

    const toApply = validLogs.map(l => ({
      type: (l.TYPE ?? l.type),
      rfid: (l.RFID ?? l.rfid),
      ts: normalizeTimeString(l.eventTime || l.createTime || l.creat_time)
    })).filter(x => x.rfid && x.ts);

    const uniqueRfids = [...new Set(toApply.map(x => x.rfid))];
    if (uniqueRfids.length === 0) return 0;

    // 读取当前库存快照
    const inventories = Process('models.hv3.stock.inventory.Get', {
      wheres: [{ column: 'rfid', value: uniqueRfids, op: 'in' }],
      limit: 100000
    });
    const invMap = new Map();
    inventories.forEach(it => invMap.set(it.rfid, it));

    let affected = 0;
    for (const rec of toApply) {
      const inv = invMap.get(rec.rfid);
      if (!inv) continue; // 无库存则忽略
      const loc = inv.current_location_id || inv.operatingRoomID || inv.cabinetID || null;
      const opTs = rec.ts;
      if (rec.type === 0) {
        // 消耗：inStock -> consumed（loc 不变）
        if (inv.status && inv.status !== 'inStock') continue; // 幂等
        Process('models.hv3.stock.inventory.Update', inv.id, { status: 'consumed' });
        Process('models.hv3.stock.stock_movement.Create', {
          rfid: rec.rfid,
          operation_type: 'Consume',
          status_from: 'inStock',
          status_to: 'consumed',
          location_from_id: loc ? String(loc) : null,
          location_to_id: loc ? String(loc) : null,
          device_id: null,
          operator_id: null,
          log_source_id: null,
          created_at: opTs
        });
        affected++;
      } else if (rec.type === 1) {
        // 消耗退回：consumed -> usedReturn（loc 不变）
        if (inv.status && inv.status !== 'consumed') continue; // 幂等/前置校验
        Process('models.hv3.stock.inventory.Update', inv.id, { status: 'usedReturn' });
        Process('models.hv3.stock.stock_movement.Create', {
          rfid: rec.rfid,
          operation_type: 'ReturnUsed',
          status_from: 'consumed',
          status_to: 'usedReturn',
          location_from_id: loc ? String(loc) : null,
          location_to_id: loc ? String(loc) : null,
          device_id: null,
          operator_id: null,
          log_source_id: null,
          created_at: opTs
        });
        affected++;
      }
    }
    return affected;
  } catch (e) {
    console.error("处理库存消耗商品失败:", e.message);
    log.Error("%v", "处理库存表中消耗商品，按消耗单进行:" + e.message);
    return 0;
  }
}
function test() {
  const now = new Date("2025-07-01 03:46:22.549"); // 当前时间（本地时区）
  console.log("当前时间:", now);

  const nowHour = now.getHours();
  const nowMinute = now.getMinutes();
  console.log("当前时间:", nowHour, nowMinute);

  return Get()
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
  const date = new Date(utcTimeString);

  // 获取本地时间的各个部分
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0"); // 0-11 → 补0
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");

  // 组合成 YYYY-MM-DD HH:mm:ss 格式
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 写一个清空消耗日志的函数，用于测试
function clearConsumableLog() {
  try {
    const result = Process("models.hv3.log.consumable_log.destroywhere", {
      
    });
  }catch(e){
    console.log("清空消耗日志失败:", e.message);
  }
}
