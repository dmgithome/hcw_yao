// 打开柜门
function openDoor(IP) {
  console.log("ip", IP);
  try {
    const headers = {
      "Content-Type": "application/json",
    };
    const url = `http://${IP}:7282/api/ZKCabinetApi/open-door`;
    const response = Process("http.post", url, null, null, null, headers);
    //console.log("response", response);
    log.Info(`打开柜门返回结果：$(response)`);
    if (response.status !== 200) {
      return Process("scripts.return.Error", null, 500, "打开柜门失败");
    }

    // 根据返回的success字段判断是否成功
    if (!response.data.success) {
      return Process("scripts.return.Error", null, 400, "打开柜门失败");
    }

    return Process("scripts.return.Success", null, "打开柜门成功");
  } catch (e) {
    log.Error("%v", "打开柜门:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常${e.message}`);
  }
}

function openLight(IP) {
  console.log("ip", IP);
  try {
    const headers = {
      "Content-Type": "application/json",
    };
    const url = `http://${IP}:7282/api/ZKCabinetApi/control-door-light`;
    const response = Process("http.post", url, null, null, null, headers);
    //console.log("response", response);
    log.Info(`打开柜灯返回结果：$(response)`);
    if (response.status !== 200) {
      return Process("scripts.return.Error", null, 500, "打开柜灯失败");
    }

    // 根据返回的success字段判断是否成功
    if (!response.data.success) {
      return Process("scripts.return.Error", null, 400, "打开柜灯失败");
    }

    return Process("scripts.return.Success", null, "打开柜灯成功");
  } catch (e) {
    log.Error("%v", "打开柜灯:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常${e.message}`);
  }
}

let duration = 3; // 持续时间，单位为秒

// 调用盘点接口(例子)
function callInventory(IP) {
  // "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory"
  try {
    const headers = {
      "Content-Type": "application/json",
    };
    // await fetch('/api/R2000Reader/resetAntennaGroup', { method: 'POST' });
    let res = Process(
      "http.post",
      "http://" + IP + ":7282/api/R2000Reader/resetAntennaGroup",
      null,
      null,
      null,
      headers
    );
    //console.log("res", res);

    //    发送 post 请求
    // let url = "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory";
    let params = {
      readerId: 0xff,
      antennasStr: "1,2,3,4,5,6,7,8",
      interval: 0,
      repeat: 1,
      customizedSession: true,
      session: 1,
      target: 0,
      runTimes: 1,
      reverseTarget: false,
      stayBTimes: 2,
      duration: duration,
    };
    let url =
      `http://${IP}:7282/api/R2000Reader/startTimedInventory?` +
      Object.keys(params)
        .map((key) => `${key}=${encodeURIComponent(params[key])}`)
        .join("&");
    const response = Process("http.post", url, null, null, null, headers);
    console.log("调用盘点接口返回结果：", response);
    log.Info(`调用盘点接口返回结果：$(response)`);
    if (response.status !== 200) {
      Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
function callStopInventory(IP) {
  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    const headers = {
      "Content-Type": "application/json",
    };

    let url = `http://${IP}:7282/api/R2000Reader/stopInventory`;
    const response = Process("http.post", url, null, null, null, headers);
    log.Info(`调用停止盘点接口返回结果：$(response)`);
    if (response.status !== 200) {
      Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
//超高频定时盘存
function callTimedInventory(IP, duration) {
  // "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory"
  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    if (!duration) {
      duration = 5;
    }
    const headers = {
      "Content-Type": "application/json",
    };
    // await fetch('/api/R2000Reader/resetAntennaGroup', { method: 'POST' });
    let res = Process(
      "http.post",
      "http://" + IP + ":7282/api/R2000Reader/resetAntennaGroup",
      null,
      null,
      null,
      headers
    );
    //console.log("res", res);

    //    发送 post 请求
    // let url = "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory";
    let params = {
      readerId: 0x01,
      antennasStr: "1,2,3,4,5,6,7,8",
      interval: 0,
      repeat: 1,
      customizedSession: true,
      session: 3,
      target: 0,
      runTimes: 1,
      reverseTarget: true,
      stayBTimes: 2,
      duration: duration,
    };
    let url =
      `http://${IP}:7282/api/R2000Reader/startTimedInventory?` +
      Object.keys(params)
        .map((key) => `${key}=${encodeURIComponent(params[key])}`)
        .join("&");
    console.log("url", url);
    const response = Process("http.post", url, null, null, null, headers);
    console.log("调用定时盘存接口返回结果：", response);
    //log.Info(`调用定时盘存接口返回结果：$(response)`);
    if (response.status !== 200) {
      Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
//超高频次数盘存
function callTimeInventory(IP, times) {
  // "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory"
  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    if (!times) {
      throw new Error("次数不能为空");
    }
    const headers = {
      "Content-Type": "application/json",
    };
    // await fetch('/api/R2000Reader/resetAntennaGroup', { method: 'POST' });
    let res = Process(
      "http.post",
      "http://" + IP + ":7282/api/R2000Reader/resetAntennaGroup",
      null,
      null,
      null,
      headers
    );
    //console.log("res", res);

    //    发送 post 请求
    // let url = "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory";
    let params = {
      readerId: 0xff,
      antennasStr: "1,2,3,4,5,6,7,8",
      interval: 0,
      repeat: times,
      customizedSession: true,
      session: 1,
      target: 0,
      runTimes: 1,
      reverseTarget: false,
      stayBTimes: 2,
    };
    let url =
      `http://${IP}:7282/api/R2000Reader/startFastInventory?` +
      Object.keys(params)
        .map((key) => `${key}=${encodeURIComponent(params[key])}`)
        .join("&");
    const response = Process("http.post", url, null, null, null, headers);
    console.log("调用次数盘存接口返回结果：", response);
    log.Info(`调用次数盘存接口返回结果：$(response)`);
    if (response.status !== 200) {
      Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

// 高频-盘点
/**
 * @param {*} IP 货柜IP
 * @param {*} type 1-整库盘点；2-快速盘存
 * @returns
 */
function highFrequencyInventory(IP, type) {
  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    // 开始高频读卡器盘存操作，支持Normal、Quick、Full三种盘存类型和单次/循环模式
    if (!type || typeof type !== "string") {
      type = "Normal"
    }
    const headers = {
      "Content-Type": "application/json",
    };
    // await fetch('/api/R2000Reader/resetAntennaGroup', { method: 'POST' });
    let url =
      `http://${IP}:7282/api/HfReaderApi/start-inventory`

    const body = {
      "inventoryType": type,
      "isLoopInventory": false
    }

    const response = Process("http.post", url, body, null, null, headers);
    log.Info(`调用定时盘存接口返回结果：$(response)`);
    if (response.status !== 200 || response.data.success !== true) {
      return Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
// 高频-停止盘点
/**
 * @param {*} IP 货柜IP
 * @returns
 */
function stopHighFrequencyInventory(IP) {
  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    // 开始高频读卡器盘存操作，支持Normal、Quick、Full三种盘存类型和单次/循环模式
    const headers = {
      "Content-Type": "application/json",
    }
    let url =
      `http://${IP}:7282/api/HfReaderApi/stop-inventory`

    const response = Process("http.post", url, null, null, null, headers);

    log.Info(`调用定时盘存接口返回结果：$(response)`);
    if (response.status !== 200 || response.data.success !== true) {
      return Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

function test() {
  return openDoor("172.0.100.131");
}

// 高频锁定
function highFrequencyLock(IP) {
  try {
    console.log("锁定");

    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    // 开始高频读卡器盘存操作，支持Normal、Quick、Full三种盘存类型和单次/循环模式
    const headers = {
      "Content-Type": "application/json",
    }
    let url = `http://${IP}:7282/api/HfReaderApi/lock`
    const body = {
      "cabinetSelect": "00",
      "rfModeSaveFlag": "00",
      "rfModeselect": "00"
    }

    const response = Process("http.post", url, body, null, null, headers);

    log.Info(`调用定时盘存接口返回结果：$(response)`);
    // if (response.status !== 200 || response.data.success !== true) {
    //   return Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    // }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

// 高频解锁
function highFrequencyUnlock(IP) {
  console.log("解锁");

  try {
    if (!IP) {
      throw new Error("IP地址不能为空");
    }
    // 开始高频读卡器盘存操作，支持Normal、Quick、Full三种盘存类型和单次/循环模式
    const headers = {
      "Content-Type": "application/json",
    }
    let url =
      `http://${IP}:7282/api/HfReaderApi/unlock`

    const body = {
      "cabinetSelect": "00",
      "rfModeSaveFlag": "00",
      "rfModeselect": "00"
    }

    const response = Process("http.post", url, body, null, null, headers);

    log.Info(`调用定时盘存接口返回结果：$(response)`);
    if (response.status !== 200 || response.data.success !== true) {
      return Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}