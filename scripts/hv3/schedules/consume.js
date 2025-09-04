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

    //格式化时间
    lastTime = formatLastUpdateTime(lastTime);
    log.Info(`系统设定按间隔${consumeInterval}分钟获取消耗单时间到，开始获取消耗单，上次更新时间${lastTime}`);

    // 优化：预先获取接口配置和绑定信息
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取消耗单");
    let consumableLog = [];

    if (spdtype == 0) {
      //调用诺浦接口
      console.log("使用诺浦接口获取消耗单日志");
      const res = Process("scripts.hv3.connect_db.db.getConsumableLog", lastTime);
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
      const params = lastTime ? { beginDate: lastTime, sdCode: sdCode } : { sdCode: sdCode };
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

      // 优化：数据预处理和验证
      const validConsumableLog = consumableLog.filter(item =>
        item && item.rfid && (item.code || item.createTime || item.consumeType)
      );

      if (validConsumableLog.length !== consumableLog.length) {
        console.log(`过滤无效数据: 原始${consumableLog.length}条，有效${validConsumableLog.length}条`);
      }

      // 优化：使用更高效的数据转换
      const addConsumableLog = validConsumableLog.map((item) => ({
        code: item.code || '',
        rfid: item.rfid,
        creat_time: item.createTime || latestTime,
        type: item.consumeType || '',
      }));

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

        // 批量插入新记录（分块处理，每次最多1800条）
        if (newRecords.length > 0) {
          const BATCH_SIZE = 1800;
          const insertColumns = ['code', 'rfid', 'creat_time', 'type'];

          for (let i = 0; i < newRecords.length; i += BATCH_SIZE) {
            const chunk = newRecords.slice(i, i + BATCH_SIZE);
            const insertValues = chunk.map(item => [
              item.code || '',
              item.rfid || '',
              item.creat_time || '',
              item.type || ''
            ]);

            try {
              Process('models.hv3.log.consumable_log.insert', insertColumns, insertValues);
              console.log(`批量插入消耗日志第 ${Math.floor(i / BATCH_SIZE) + 1} 批：${chunk.length} 条记录成功`);
            } catch (batchError) {
              console.error(`批量插入第 ${Math.floor(i / BATCH_SIZE) + 1} 批失败:`, batchError.message);
              // 如果批量插入失败，降级为单条插入
              chunk.forEach((item) => {
                try {
                  Process("models.hv3.log.consumable_log.create", item);
                } catch (singleError) {
                  console.error(`单条插入失败 rfid:${item.rfid}`, singleError.message);
                }
              });
            }
          }

          console.log(`批量插入消耗日志完成：总共插入 ${newRecords.length} 条记录`);
        }
      }

      //优化：记录消耗更新的时间
      const lastUpdateTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
      const sysconfigConsumeId = consumeTimeObj?.id;

      // 优化：使用更高效的更新方式
      try {
        if (sysconfigConsumeId) {
          Process("models.hv3.setting.sysconfig.Update", sysconfigConsumeId, {
            value: lastUpdateTime,
          });
        } else {
          Process("models.hv3.setting.sysconfig.Create", {
            name: "lastupdateconsumedate",
            value: lastUpdateTime,
          });
        }
        console.log(`更新消耗时间配置成功: ${lastUpdateTime}`);
      } catch (updateError) {
        console.error("更新消耗时间配置失败:", updateError.message);
        // 不影响主流程，继续执行
      }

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

//处理库存表中消耗商品，按消耗单进行（优化版本：减少数据库查询和内存使用）
function delInventoryByConsumableLog(consumableLog) {
  try {
    // 优化：预先过滤出需要处理的消耗日志（TYPE == 0）
    const validConsumeLogs = consumableLog.filter(log => log.TYPE == 0);
    if (validConsumeLogs.length === 0) {
      console.log("没有需要处理的消耗商品（TYPE == 0）");
      return 0;
    }

    // 优化：收集所有需要查询的 RFID，避免重复
    const consumeRfids = [...new Set(validConsumeLogs.map(log => log.RFID).filter(rfid => rfid))];
    if (consumeRfids.length === 0) {
      console.log("没有有效的 RFID 需要处理");
      return 0;
    }

    console.log(`开始处理 ${consumeRfids.length} 个唯一 RFID 的消耗商品`);

    // 优化：直接查询匹配的库存记录，减少数据传输
    const matchingInventory = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        { column: "type", value: "outOfStock" },
        { column: "rfid", value: consumeRfids, op: "in" }
      ]
    });

    if (matchingInventory.length > 0) {
      // 优化：建立 RFID 映射表，提高查找效率
      const consumeRfidSet = new Set(consumeRfids);

      // 过滤出需要删除的库存记录ID
      const idsToDelete = matchingInventory
        .filter(item => consumeRfidSet.has(item.rfid))
        .map(item => item.id);

      if (idsToDelete.length > 0) {
        console.log(`找到消耗商品个数: ${idsToDelete.length}`);

        // 批量删除库存记录
        const result = Process("models.hv3.stock.inventory.destroywhere", {
          wheres: [{ column: "id", value: idsToDelete, op: "in" }],
        });

        console.log(`成功删除 ${result} 条库存记录`);
        return result;
      } else {
        console.log("没有找到需要删除的库存记录");
      }
    } else {
      console.log("没有找到匹配的 outOfStock 库存记录");
    }

    return 0;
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