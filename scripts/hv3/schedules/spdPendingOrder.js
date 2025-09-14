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
    //判断当前时刻是否大于上次更新时间+间隔时间
    if (!isUpdateDate(lastTime, interval)) {
      console.log("没有到更新时间");
      return false;
    }
    log.Info("更新上架单和退库单时间到，开始更新");
    //格式化时间
    lastTime = formatLastUpdateTime(lastTime); // 假设上次更新时间
    Process(
      "scripts.hv3.stock.pending_inbound_order.updatePendingInboundOrder",
      lastTime
    );
    log.Info("待上架单更新完成");
    log.Info("开始更新退库单");
    updateReturnOrder(lastTime);
    log.Info("退库单更新完成");

    //记录消耗更新的时间
    const lastUpdateTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const sysconfigConsumeId = sysconfigObj?.id;
    if (sysconfigConsumeId) {
      Process("models.hv3.setting.sysconfig.save", {
        id: sysconfigConsumeId,
        value: lastUpdateTime,
      });
    } else {
      Process("models.hv3.setting.sysconfig.create", {
        name: "lastupdatependingorderdate",
        value: lastUpdateTime,
      });
    }
    console.warn("更新消耗单时间完成");
  } catch (e) {
    console.warn("侍上架单和退库单更新时报错:" + e.message);
    log.Error("侍上架单和退库单更新时报错" + e.message);
  }
}
//获取spd的退库单
function updateReturnOrder() {
  try {
    /**
     * 获取时间上次获取退库单的时间
     */
    let startDate = getLastUpdateTime("last_update_pending_return_order_date");
    const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
      wheres: [{ column: "name", value: "last_update_pending_return_order_date" }],
      limit: 1,
    })[0];
    //判断当前时刻是否大于上次更新时间+间隔时间

    //格式化时间
    startDate = formatLastUpdateTime(startDate); // 假设上次更新时间
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取退库单");

    let _data = [];
    if (spdtype == 0) {
      //调用诺诺接口
      let res = Process(
        "scripts.hv3.connect_db.db.getPendingReturnOrder",
        startDate
      );
      if (_data.length > 0) {
        _data = res;
      }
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
      if (response.code == 200) {
        _data = response.data;
      }
    }
    console.log("获取到的退库单", _data);
    if (_data?.length === 0) {
      console.log("没有需要更新的退库单");
      return;
    }
    console.log("开始更新退库单", _data);

    addReturnOrder(_data, sysconfigObj);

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
    const today = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const date = new Date(today);
    date.setDate(date.getDate() - 7);
    return date;
  }
  return lastTime;
}
