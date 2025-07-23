//科室申领
function timedApply() {
  try {
    const business = Process("models.hv3.setting.business.Get", {
      limit: 1,
    })[0];
    if (!business || !business.isEnableAutoApplication) {
      return;
    }
    //获取自动申领规则
    const autoRule = Process("models.hv3.setting.auto_apply.Get", {
      limit: 1,
    })[0];
    if (!autoRule) {
      return;
    }
    //判断订货点触发
    if (autoRule.isTriggerAtLowStock) {
      //判断是否到了每天时间点触发
      const lowStockTime = autoRule.lowStockTime;
      if (lowStockTime) {
        const arrTime = lowStockTime.split(":");
        if (arrTime.length > 1) {
          const hour = arrTime[0];
          const minute = arrTime[1];
          const now = new Date();
          const nowHour = now.getHours();
          const nowMinute = now.getMinutes();
          if (
            Number(nowHour) == Number(hour) &&
            Number(nowMinute) == Number(minute)
          ) {
            //触发订货点科室自动申领，调用订货点自动申领方法
            orderPointApply(autoRule.triggerType);
          }
        }
      } else {
        console.log("lowStockTime为空");
      }
    }
    //判断固定时间触发
    if (autoRule.isTriggerByFixtime) {
      //判断当天是否是周期里
      const fixedWeek = autoRule.fixedWeek;
      //获取当前星期
      const days = [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
      ];
      const dayOfWeek = days[new Date().getDay()];
      if (fixedWeek.includes(dayOfWeek)) {
        //判断是否到了固定时间
        const fixedTime = autoRule.fixtime;
        if (fixedTime) {
          const arrTime = fixedTime.split(":");
          if (arrTime.length > 1) {
            const hour = arrTime[0];
            const minute = arrTime[1];
            const now = new Date();
            const nowHour = now.getHours();
            const nowMinute = now.getMinutes();
            if (
              Number(nowHour) == Number(hour) &&
              Number(nowMinute) == Number(minute)
            ) {
              //触发固定时间自动申领，调用固定时间自动申领方法
              fixedTimeApply(autoRule.triggerType);
            }
          }
        }
      }
    }
  } catch (e) {
    log.Error("%v", "自动申领失败:" + e.message);
    console.log("自动申领失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
//订货点自动申领 "type": "1-定量补货；0-最大库存补货"
function orderPointApply(type) {
  log.Info("订货点自动申领开始");
  console.log("订货点自动申领开始");

  const stock = Process("scripts.hv3.inventory.inventory.getStockQuantity");
  console.log("stock", stock);

  const stockWarningList = Process("models.hv3.setting.stock.get", {
    wheres: [
      {
        column: "participateInApplication",
        value: 1,
      },
    ],
  });

  //获取申领单中已申领无补货的耗材
  const applyOrderList = Process("models.hv3.log.apply_detail.Get", {
    wheres: [
      {
        column: "state",
        value: "申领",
      },
    ],
  });

  // 获取当前库存数据
  const stockData = stock.status === 200 ? stock.data : {};

  // 创建已申领商品代码集合，用于快速查找
  const appliedCodes = new Set(applyOrderList.map((item) => item.code));

  // 筛选符合条件的耗材
  const suppliesList = [];

  stockWarningList.forEach((item) => {
    const currentStock = stockData[item.code] || 0; // 当前库存
    const maxStock = item.maxStockQuantity || 0; // 最大库存
    const quantityReplenishment = item.quantityReplenishment || 0; // 定量补货数量
    const reorderPointQuantity = item.reorderPointQuantity || 0; // 订货点补货数量
    // 判断：最大库存小于当前库存 且 商品没有申领
    if (currentStock < reorderPointQuantity && !appliedCodes.has(item.code)) {
      const num = type ? quantityReplenishment : maxStock - currentStock;
      // 过滤数量小于等于0的商品
      if (num > 0) {
        suppliesList.push({
          code: item.code,
          num: num,
        });
      }
    }
  });

  console.log("符合条件的耗材列表:", suppliesList);
  if (suppliesList.length > 0) {
    const data = {
      userID: 0,
      number: suppliesList.reduce((sum, item) => sum + item.num, 0),
      type: "auto",
      suppliesList: suppliesList,
    };

    console.log("生成的申领对象:", data);
    try {
      Process("scripts.hv3.apply.apply.createApplyOrder", data);
    } catch (e) {
      console.log("自动申领失败:" + e.message);
    }
  }
}

//固定时间自动申领"type": "1-定量补货；0-最大库存补货"
function fixedTimeApply(type) {
  log.Info("固定时间自动申领开始");
  console.log("固定时间自动申领开始");

  let { suppliesList, hasAppWithoutReplList } = getStockStatus(type);
  console.log("符合条件的耗材列表:", suppliesList);
  log.Info("符合缺货申领条件的耗材列表:", JSON.stringify(suppliesList));
  if (suppliesList.length > 0) {
    const data = {
      userID: 0,
      number: suppliesList.reduce((sum, item) => sum + item.num, 0),
      type: "auto",
      suppliesList: suppliesList,
    };

    console.log("生成的申领对象:", data);
    try {
      Process("scripts.hv3.apply.apply.createApplyOrder", data);
    } catch (e) {
      console.log("自动申领失败:" + e.message);
    }
  }
}
//统计当前库存缺货情况,包括缺货未申领和缺货已申领，补货方式：type="1-定量补货；0-最大库存补货",默认是最大库存补货
//返回：{ suppliesList（缺货没申领）, hasAppWithoutReplList（缺货已申领）  }
function getStockStatus(type = false) {
  console.log(
    "统计当前库存缺货情况,包括缺货未申领和缺货已申领,补货方式：type=",type==false?"最大库存补货":"定量补货"
  );
  //获取当前库存
  const stock = Process("scripts.hv3.inventory.inventory.getStockQuantity");

  const stockWarningList = Process("models.hv3.setting.stock.get", {
    wheres: [
      {
        column: "participateInApplication",
        value: 1,
      },
    ],
  });

  // 获取当前库存数据
  //获取申领单中已申领无补货的耗材
  const applyOrderList = Process("models.hv3.log.apply_detail.Get", {
    wheres: [
      {
        column: "state",
        value: "申领",
      },
    ],
  });

  // 获取当前库存数据
  const stockData = stock.status === 200 ? stock.data : {};
  console.log("当前库存数据：", JSON.stringify(stockData));
  log.Info("当前库存数据：", JSON.stringify(stockData));
  // 创建已申领商品子码集合,过滤空值，用于快速查找
  const appliedCodes = new Set(
    applyOrderList.filter((x) => x.code).map((item) => item.code)
  );

  // 筛选符合条件的耗材
  const suppliesList = []; //缺货没申领
  const hasAppWithoutReplList = []; //  缺货已申领;

  stockWarningList.forEach((item) => {
    let currentStock = stockData[item.code] || 0; // 当前库存
    let maxStock = item.maxStockQuantity || 0; // 最大库存
    let quantityReplenishment = item.quantityReplenishment || 0; // 定量补货数量

    // 判断：当前库存小于最大库存 且商品没有申领
    if (currentStock < maxStock) {
      console.log("当前库存小于最大库存,属于缺货状态：" + item.code);
      if (appliedCodes.has(item.code)) {
        console.log("该商品添加到缺货已申领列表：" + item.code);
        //已申领
        hasAppWithoutReplList.push({
          code: item.code,
          safeStockQuantity: item.safeStockQuantity,
          number: currentStock,
          maxStockQuantity: maxStock,
        });
      } else {
        //没有申领
        console.log("该商品添加到缺货未申领列表：" + item.code);

        const num = type ? quantityReplenishment : maxStock - currentStock;
        log.Info(item.code + "商品，计算需申领的数量num=" + num);
        console.log(item.code + "商品，计算需申领的数量num=" + num);
        // 过滤数量小于等于0的商品
        if (num > 0) {
          suppliesList.push({
            code: item.code,
            num: num,
            safeStockQuantity: item.safeStockQuantity,
            number: currentStock,
            maxStockQuantity: maxStock,
          });
        } else {
          log.Error(
            `商品${item.code}由于计算得申领数量为${num}<=0，无法申领，不添加到申领列表中`
          );
        }
      }
    }
  });
  console.log("缺货未申领:", suppliesList);
  console.log("缺货已申领:", hasAppWithoutReplList);
  return { suppliesList, hasAppWithoutReplList };
}
