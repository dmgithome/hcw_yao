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
