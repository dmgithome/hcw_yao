// spd相关接口调用

// 获取spd 地址 "http://192.168.143.34:9061"
function getSpdUrl() {
  let _spdList = Process("scripts.hv3.interface.getSpdUrl");
  return _spdList[0].value;
}

// 获取所有仓库信息
/**
 * 获取仓库列表,测试 yao run scripts.supplyroom.spd_api.getAllRepositoryTree "https://spd.healthsource.top"
 * @param {*} spdUrl //spd url+port
 * @returns
 */
function getAllRepositoryTree() {
  try {
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "所有仓库");

    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }
    const data = Process("models.hv3.setting.system.Get", {})[0];
    if (!data) {
      throw new Error("系统设置未配置");
    }
    let sdType = 0;
    if (data.systemApplicationScene == "highValueCabinet") {
      sdType = 1;
    } else if (data.systemApplicationScene == "lowValueCabinet") {
      sdType = 2;
    } else if (data.systemApplicationScene == "consumableHouse") {
      sdType = 3;
    }

    if (spdtype == 0) {
      //调用诺诺接口
      // url += `?type=${sdType}`;
      const response = Process("http.get", url);
      console.warn("response", response);
      const formattedData = {
        status: 200,
        message: "请求成功",
        data: response.data.resultOBJ,
      };
      return formattedData;
    } else {
      //调用第三方spd接口
      params = {
        sdType: sdType
      };

      console.log("beginDate", params);
      const response = SpdhttpPost2(params, url);
      //  Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
      const formattedData = {
        status: 200,
        message: "请求成功",
        data: response.data,
      };
      return formattedData;
    }

  } catch (e) {
    log.Error("%v", "获取spd仓库列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

//
/**
 * 绑定仓库
 * @param {*} rpId //仓库ID
 * @param {*} sdCode    //智能设备唯一编号
 * @param {*} sdIp  //智能柜IP
 * @param {*} sdType //智能设备类型
 * @returns
 */
function bindRepository(rpId, sdCode, sdIp, sdType, rpName) {
  try {
    const [type, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "绑定仓库"); // 获取spd地址
    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }
    if (url === "") {
      return Process("scripts.return.Error", null, 400, "未找到spd地址,请检查是否添加spd服务器地址")
    }
    if (!rpId || !sdCode || !sdIp || !sdType || !rpName) {
      return Process("scripts.return.Error", null, 400, "参数不能为空");
    }
    const body = {
      rpId: rpId,
      sdCode: sdCode,
      sdIp: sdIp,
      sdType: Number(sdType),
    };

    let bindRs = null
    if (type === 1) {
      // 第三方接口 
      bindRs = SpdhttpPost2(body, url)
    } else {
      body.rpId = Number(rpId);
      bindRs = SpdhttpPost(body, url);
    }

    if (bindRs.code === 200 || bindRs.success) {
      // 修改本地数据库
      Process("models.hv3.cabinet.smart_cabinet_bind.update", 1, {
        rpId: rpId,
        rpName: rpName,
      });

      log.Info("绑定仓库成功");
      return Process("scripts.return.Success", null, "绑定仓库成功");
    } else {
      log.Error("绑定仓库失败");
      return Process("scripts.return.Error", null, 400, bindRs.message);
    }
  } catch (e) {
    log.Error("绑定仓库失败:%v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 解除仓库绑定
 *
 * @param {*} sdCode    //智能设备唯一编号
 * @returns
 */
function unbindRepository(sdCode) {
  log.Info("开始解除仓库绑定");
  // const spdUrl = getSpdUrl();
  // const url = spdUrl + `/admin/foreign/bd/un/bind?sdCode=${sdCode}`; // 请替换为实际的请求地址

  try {
    const [type, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "解绑仓库"); // 获取spd地址
    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }
    if (url === "") {
      return Process("scripts.return.Error", null, 400, "未找到spd地址,请检查是否添加spd服务器地址")
    }
    let unbindRs = null
    // 从本地绑定信息取 rpId，部分三方SPD需要传入 id
    const bindData = Process("models.hv3.cabinet.smart_cabinet_bind.get", {})[0];
    const rpId = bindData ? bindData.rpId : '';
    if (type === 1) {
      // 第三方接口：优先携带 id；兼容仅需 sdCode 的实现
      const payload = { sdCode };
      if (rpId !== undefined && rpId !== null && String(rpId).trim() !== '') {
        payload.id = Number(rpId);
      }
      unbindRs = SpdhttpPost2(payload, url)
      log.Info("第三方解除仓库绑定结果:", unbindRs);
    } else {
      unbindRs = SpdhttpGet(url + "?sdCode=" + sdCode); // 请替换为实际的请求地址
      log.Info("本地解除仓库绑定结果:", unbindRs);
    }

    if ((unbindRs.code && unbindRs.code === 200) || unbindRs.success || (unbindRs.status && unbindRs.status === 200)) {
      log.Info("解除仓库绑定成功");
      // 修改本地数据库
      // const query = new Query("default");
      //use statement
      const data = Process("models.hv3.cabinet.smart_cabinet_bind.get", {})[0];
      if (!data) {
        log.Error("解除仓库绑定成功，但修改本地库找不到定失败");
        return Process(
          "scripts.return.Error",
          null,
          400,
          "已解绑，但修改本地库找不到定失败"
        );
      }
      Process("models.hv3.cabinet.smart_cabinet_bind.update", data.id, {
        rpId: "",
        rpName: "",
      });
      log.Info("解除仓库绑定信息更新成功");
      return Process("scripts.return.Success", null, "解除仓库绑定成功");
    } else {
      log.Error("解除仓库绑定失败:" + unbindRs?.message);
      return Process(
        "scripts.return.Error",
        null,
        400,
        `解除仓库绑定失败:${unbindRs?.message}`
      );
    }
  } catch (error) {
    log.Error("解除仓库绑定失败:%v", error);
    return Process(
      "scripts.return.Error",
      null,
      400,
      "解除仓库绑定失败:" + error.message
    );
  }
}

// 根据院内码获取耗材信息
/*
 * @param {*} rfids //院内码
 * @returns
 */
function queryStock(rfids) {
  try {
    const [type, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "唯一码查询");

    if (!status) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "请求失败,请先配置spd服务器地址"
      );
    }
    if (!url) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "请求失败,请先配置spd服务器地址"
      );
    }
    if (!rfids || typeof rfids !== "string") {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "格式错误:参数rfids不能为空且必须是字符串类型"
      )
    }

    let res = null;
    if (type == 0) {
      // 诺普
      res = queryStockByNop(rfids, url);
    } else {
      // 第三方
      res = queryStockByThird(rfids, url);
    }
    if (res.code === 200 || res.success) {
      log.Info("院内码获取耗材信息成功");

      var data = {
        items: res.data.data ? res.data.data : res.data,
      };
      return Process("scripts.return.Success", data, "院内码获取耗材信息成功");
    } else {
      log.Error("院内码获取耗材信息失败");
      return Process(
        "scripts.return.Error",
        null,
        400,
        res.message || "院内码获取耗材信息失败"
      );
    }

  } catch (e) {
    log.Error("院内码获取耗材信息失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

// 诺普：根据院内码获取耗材信息
/**
 * 
 * @param {string} rfids 院内码
 * @param {string} url 请求地址
 * @returns 
 */
function queryStockByNop(rfids, url) {
  try {
    // 获取设备唯一编码
    const deviceInfo = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    )[0];
    if (!deviceInfo) {
      throw new Error("请先添加货柜组");
    }
    const sn = deviceInfo.sdCode || ""; // 假设设备信息中有唯一编码字段
    const groupType = deviceInfo.groupType || "";
    if (sn == "") {
      throw new Error("请先绑定仓库，并设置设备唯一码sdCode");
    }
    if (groupType == "") {
      throw new Error("分组方式为空，分组方式 1-子码 2-院内码");
    }

    const body = {
      rfids: rfids, // 院内码，多个院内码用逗号分隔
      sn: sn, // 智能设备唯一编号
      groupType: groupType, // 分组方式，1-子码，2-院内码
    };

    let contentType = "application/x-www-form-urlencoded";

    return SpdhttpPost(body, url, contentType);

  } catch (error) {
    log.Error("queryStockByNop function:院内码获取耗材信息失败:%v", error);
    return Process(
      "scripts.return.Error",
      null,
      400,
      "院内码获取耗材信息失败:" + error.message
    );
  }
}

// 第三方：根据院内码获取耗材信息
/**
 *
 * @param {string} rfids 院内码
 * @param {string} url 请求地址
 * @returns
 */
function queryStockByThird(rfids, url) {
  try {
    const deviceInfo = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    )[0];
    if (!deviceInfo) {
      throw new Error("请先添加货柜组");
    }
    const sdCode = deviceInfo.sdCode || ""; // 假设设备信息中有唯一编码字段
    if (sdCode == "") {
      throw new Error("请先绑定仓库，并设置设备唯一码sdCode");
    }
    const body = {
      rfids: rfids, // 院内码，多个院内码用逗号分隔
      sdCode: sdCode, // 智能设备唯一编号
    };
    return SpdhttpPost2(body, url);

  } catch (error) {
    log.Error("queryStockByThird function:院内码获取耗材信息失败:%v", error);
    return Process(
      "scripts.return.Error",
      null,
      400,
      "院内码获取耗材信息失败:" + error.message
    );
  }
}


//不使用
// function queryStock1111(rfids) {
//   try {
//     const spdUrl = getSpdUrl();
//     const url = spdUrl + "/admin/SPD/Device/HighCost/QueryStock"; // 请替换为实际的请求地址

//     // 获取设备唯一编码
//     const deviceInfo = Process(
//       "models.hv3.cabinet.smart_cabinet_bind.Get",
//       {}
//     )[0]; // 假设这是获取设备信息的函数
//     const sn = deviceInfo.sdCode || ""; // 假设设备信息中有唯一编码字段
//     const groupType = deviceInfo.groupType;

//     // deviceInfo.sdCode 为null 或者 undefined 时，返回错误信息
//     if (!deviceInfo.sdCode) {
//       throw new Error("请先绑定仓库，并设置设备唯一码");
//     }

//     const body = {
//       rfids: rfids, // 院内码，多个院内码用逗号分隔
//       sn: sn, // 智能设备唯一编号
//       groupType: groupType, // 分组方式，1-子码，2-院内码
//     };

//     // 可选：添加请求头信息
//     const headers = {
//       "Content-Type": "application/x-www-form-urlencoded",
//     };
//     const response = Process("http.post", url, body, null, null, headers);
//     if (!response?.data) {
//       throw new Error("spd获取院内码超时");
//     }
//     log.Info("spd获取院内码结果", response);
//     console.log("spd获取院内码结果", response);
//     var data = response?.data?.resultOBJ;

//     const formattedData = {
//       status: 200,
//       message: "",
//       data: {
//         items: data,
//       },
//     };
//     return formattedData;
//   } catch (error) {
//     log.Error("spd获取院内码失败: %v", error);
//     throw error;
//   }
// }

// 测试
function test() {
  let sdCode = "d45e5b3c-11bd-4168-b9e6-c2fa0c30aac5";
  return unbindRepository(sdCode);
}


//申领单提交到spd
function sentApplyOrderToSpd(params) {
  const spdUrl = getSpdUrl();
  const url = spdUrl + "/admin/foreign/apply/add";
  return SpdhttpPost(params, url);
}
//spd接口调用的post请求
function SpdhttpPost(params, url, contentType) {
  const body = params;
  console.log("spd申领请求地址", url);
  log.Info("spd申领请求URL", url);
  log.Info("spd申领请求参数", body);
  console.log("body:", body);
  if (!body) {
    throw new Error("参数不能为空");
  }
  // 可选：添加请求头信息
  const headers = {
    "Content-Type": contentType || "application/json",
  };
  try {
    console.error("headers:", headers, url, body); // 打印 headers 以确认是否正确设置了 Content-Type
    const response = Process('http.post', url, body, null, null, headers);
    log.Info("spd返回请求结果", response);
    if (response && response.code == 200) {
      return {
        message: response.data.resultMsg,
        success: response.data.resultSuccess,
        data: response.data.resultOBJ,
      };
    } else {
      log.Error(`SPD接口调用失败:, ${response?.message},${url}`);
      throw new Error(response?.message || "SPD接口调用失败");
    }
  } catch (error) {
    log.Error(`SPD接口调用异常或超时:, ${error},${url}`);
    console.log(`SPD接口调用异常或超时:, ${error},${url}`);
    throw error;
  }
}
//按第三方spd接口调用的post请求
/**
 * 
 * @param {*} params 请求体
 * @param {*} url 地址
 * @param {*} contentType 参数类型
 * @returns 
 */
function SpdhttpPost2(params, url, contentType) {
  const body = params;
  console.log("spd申领请求地址", url);
  log.Info("spd申领请求URL", url);
  log.Info("spd申领请求参数", body);
  console.log("body:", body);
  if (!body) {
    throw new Error("参数不能为空");
  }
  // 可选：添加请求头信息
  const headers = {
    "Content-Type": contentType || "application/json",
  };
  console.log("headers:", headers); // 打印 headers 以确认是否正确设置了 Content-Type
  try {
    const response = Process("http.post", url, body, null, null, headers);
    log.Info("spd返回请求结果:", response);
    console.log("spd返回请求结果:", response);
    if (response && response.code == 200) {
      return {
        message: response.data.msg,
        code: response.data.code,
        data: response.data?.data ||response.data?.result,
      };
    } else {
      console.log("spd接口调用失败:", response);
      log.Error(`SPD接口调用失败:, ${response?.message},${url}`);
      throw new Error(response?.message || "SPD接口调用失败");
    }
  } catch (error) {
    log.Error(`SPD接口调用异常或超时:, ${error},${url}`);
    console.log(`SPD接口调用异常或超时:, ${error},${url}`);
    throw error;
  }
}
function SpdhttpGet(url) {
  console.log("spd申领请求地址", url);
  log.Info("spd申领请求URL", url);
  // 可选：添加请求头信息
  const headers = {
    "Content-Type": "application/json",
  };
  try {
    const response = Process("http.get", url, null, null, null, headers);
    log.Info("spd申领请求结果", response);
    console.log(response);
    if (response && response.code == 200) {
      return {
        message: response.data.resultMsg,
        success: response.data.resultSuccess,
        data: response.data.resultOBJ,
      };
    } else {
      log.Error(`SPD接口调用失败:, ${response?.message},${url}`);
      throw new Error(response?.message || "SPD接口调用失败");
    }
  } catch (error) {
    log.Error(`SPD接口调用异常或超时:, ${error},${url}`);
    console.log(`SPD接口调用异常或超时:, ${error},${url}`);
    throw error;
  }
}
function test2() {
  // const url = "http://localhost:5288/WeatherForecast?sdCode=112";
  // let ret = SpdhttpGet(url);
  let sdCode = "112";
  // 调用 unbindRepository 函数并打印结果
  // 调用 unbindRepository 函数并打印结果
  let ret = unbindRepository(sdCode);
  console.log(ret);
  return ret;
}


function test3() {
  let params = {
    "sdType": 1
  }
  let url = "http://w9.ao-tu.com/SPD-API/Repository/get"
  console.log('测试')
  return console.log("**", http.Get(url))
}

function test4() {
  let params = {
    "sdType": 1,
  }
  let url = "http://192.168.143.34:9061/admin/foreign/repository/getAllRepositoryTree"
  return SpdhttpGet(url)
}

function test5() {
  // 使用fetch 发送GET请求
  // fetch("http://w9.ao-tu.com/SPD-API/Repository/get").then(response => {
  //   if (!response.ok) {
  //     throw new Error("网络请求失败");
  //   }
  //   console.log("测试结果",response)
  //   return response.json(); // 解析响应为JSON
  // })

  fetcher('http://w9.ao-tu.com/SPD-API/Repository/get', { method: 'GET' });
}
