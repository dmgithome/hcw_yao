//获取消耗单日志
function Get() {
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", {
      limit: 1,
    })[0];
    if (!systemSetting) {
      return;
    }
    const consumeInterval = systemSetting.consumeRecord;
    if (!consumeInterval) {
      return;
    }
    //获取上次更新消耗单的时间
    const consumeTimeObj = Process("models.hv3.setting.sysconfig.Get", {
      wheres: [{ column: "name", value: "lastupdateconsumedate" }],
      limit: 1,
    })[0];

    let lastTime = consumeTimeObj?.value;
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
    //获取消耗单日志
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取消耗单");
    let consumableLog = [];
    if (spdtype == 0) {
      //调用诺浦接口
      const res = Process(
        "scripts.hv3.connect_db.db.getConsumableLog",
        lastTime
      );
      if (res.length > 0) {
        consumableLog = res;
      }
    } else {
      //调用第三方spd接口
      if (!status) {
        throw new Error("获取上架单未配置或未启用");
      }
      //调用第三方spd接口
      const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
      if (!sdCode) {
        throw new Error("未查询到智能柜绑定信息");
      }
      let params = {};
      if (lastTime) {
        params = {
          beginDate: lastTime,
          sdCode: sdCode
        };
      }
      console.log("params", params);
      const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
      if (response && response.code == 200) {
        consumableLog = response.data;
      }
    }

    if (consumableLog && consumableLog.length > 0) {
      const latestTime = Process("utils.now.datetime");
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

      //记录消耗更新的时间
      const lastUpdateTime = Process("utils.now.datetime");
      const sysconfigConsumeId = consumeTimeObj?.id;

      if (sysconfigConsumeId) {
        Process("models.hv3.setting.sysconfig.save", {
          id: sysconfigConsumeId,
          value: lastUpdateTime,
        });
      } else {
        Process("models.hv3.setting.sysconfig.create", {
          name: "lastupdateconsumedate",
          value: lastUpdateTime,
        });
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
    const latestTime = Process("utils.now.datetime");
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

//处理库存表中消耗商品，按消耗单进行
function delInventoryByConsumableLog(consumableLog) {
  try {
    const inventory = Process("models.hv3.stock.inventory.get", {
      wheres: [{ column: "type", value: "outOfStock" }],
    });

    if (inventory.length > 0) {
      const ids = inventory
        .filter((item) =>
          consumableLog.some((log) => log.RFID == item.rfid && log.TYPE == 0)
        )
        .map((item) => item.id);
      if (ids.length > 0) {
        console.log("找到消耗商品个数:" + ids.length);
        const result = Process("models.hv3.stock.inventory.destroywhere", {
          wheres: [{ column: "id", value: ids, op: "in" }],
        });

        return result;
      }
    }
    return 0;
    //获取消耗单日志
  } catch (e) {
    console.log("e:", e.message);
    log.Error("%v", "处理库存表中消耗商品，按消耗单进行:" + e);
  }
}
function test() {
  const now = new Date("2025-07-01 03:46:22.549"); // 当前时间（本地时区）
  console.log("当前时间:", now);

  const nowHour = now.getHours();
  const nowMinute = now.getMinutes();
  console.log("当前时间:", nowHour, nowMinute);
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