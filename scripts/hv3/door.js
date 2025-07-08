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
    console.log("res", res);

    //    发送 post 请求
    // let url = "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory";
    let params = {
      readerId: 0xff,
      antennasStr: "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16",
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
//定时盘存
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
    console.log("res", res);

    //    发送 post 请求
    // let url = "http://172.0.100.131:7282/api/R2000Reader/startTimedInventory";
    let params = {
      readerId: 0x01,
      antennasStr: "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16",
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
    const response = Process("http.post", url, null, null, null, headers);
    log.Info(`调用定时盘存接口返回结果：$(response)`);
    if (response.status !== 200) {
      Process("scripts.return.Error", null, 500, "调用盘点接口失败");
    }
    return Process("scripts.return.Success", response, "调用盘点接口成功");
  } catch (e) {
    log.Error("%v", "调用盘点接口:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
//次数盘存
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
    console.log("res", res);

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

function test() {
  return openDoor("172.0.100.131");
}
