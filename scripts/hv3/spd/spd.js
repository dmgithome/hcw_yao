// SPD 相关接口调用（仅诺浦模式）
// 仓库绑定/解绑、库存查询等业务接口

// ============================================================
// 仓库管理
// ============================================================

// 获取所有仓库信息
function getAllRepositoryTree() {
  try {
    var result = Process("scripts.hv3.interface.getSpdUrlByName", "所有仓库");
    var status = result[0];
    var url = result[1];

    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }

    var data = Process("models.hv3.setting.system.Get", {})[0];
    if (!data) {
      throw new Error("系统设置未配置");
    }

    var sdType = 0;
    if (data.systemApplicationScene === "highValueCabinet") {
      sdType = 1;
    } else if (data.systemApplicationScene === "lowValueCabinet") {
      sdType = 2;
    } else if (data.systemApplicationScene === "consumableHouse") {
      sdType = 3;
    }

    var response = Process("http.get", url);
    console.warn("response", response);

    return {
      status: 200,
      message: "请求成功",
      data: response.data.resultOBJ
    };

  } catch (e) {
    log.Error("%v", "获取spd仓库列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// 绑定仓库
function bindRepository(rpId, sdCode, sdIp, sdType, rpName) {
  try {
    var result = Process("scripts.hv3.interface.getSpdUrlByName", "绑定仓库");
    var status = result[0];
    var url = result[1];

    if (!status) {
      throw new Error("绑定仓库接口未配置或未启用");
    }
    if (url === "") {
      return Process("scripts.return.Error", null, 400, "未找到spd地址,请检查是否添加spd服务器地址");
    }
    if (!rpId || !sdCode || !sdIp || !sdType || !rpName) {
      return Process("scripts.return.Error", null, 400, "参数不能为空");
    }

    var body = {
      rpId: Number(rpId),
      sdCode: sdCode,
      sdIp: sdIp,
      sdType: Number(sdType)
    };

    var bindRs = SpdhttpPost(body, url);

    if (bindRs.code === 200 || bindRs.success) {
      log.Info("绑定仓库成功");
      return Process("scripts.return.Success", null, "绑定仓库成功");
    } else {
      log.Error("绑定仓库失败");
      return Process("scripts.return.Error", null, 400, bindRs.message);
    }
  } catch (e) {
    log.Error("绑定仓库失败:%v", e.message);
    return Process("scripts.return.Error", null, 500, "异常:" + e.message);
  }
}

// 解除仓库绑定
function unbindRepository(sdCode) {
  log.Info("开始解除仓库绑定, sdCode(rpId):", sdCode);

  try {
    var result = Process("scripts.hv3.interface.getSpdUrlByName", "解绑仓库");
    var status = result[0];
    var url = result[1];

    if (!status) {
      throw new Error("解绑仓库接口未配置或未启用");
    }
    if (url === "") {
      return Process("scripts.return.Error", null, 400, "未找到spd地址,请检查是否添加spd服务器地址");
    }

    var unbindRs = SpdhttpGet(url + "?sdCode=" + sdCode);
    log.Info("解除仓库绑定结果:", unbindRs);

    if ((unbindRs.code && unbindRs.code === 200) || unbindRs.success || (unbindRs.status && unbindRs.status === 200)) {
      log.Info("解除仓库绑定成功");

      // 修改本地数据库
      var data = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {})[0];
      if (!data) {
        log.Error("解除仓库绑定成功，但修改本地库找不到绑定记录");
        return Process("scripts.return.Error", null, 400, "已解绑，但修改本地库找不到绑定记录");
      }

      Process("models.hv3.cabinet.smart_cabinet_bind.update", data.id, {
        rpId: "",
        rpName: ""
      });

      log.Info("解除仓库绑定信息更新成功");
      return Process("scripts.return.Success", null, "解除仓库绑定成功");
    } else {
      log.Error("解除仓库绑定失败:" + (unbindRs.message || ""));
      return Process("scripts.return.Error", null, 400, "解除仓库绑定失败:" + (unbindRs.message || ""));
    }
  } catch (error) {
    log.Error("解除仓库绑定失败:%v", error);
    return Process("scripts.return.Error", null, 400, "解除仓库绑定失败:" + error.message);
  }
}

// 强制解绑仓库（不依赖本地绑定记录）
function forceUnbindRepository(rpId) {
  log.Info("开始强制解绑仓库, rpId:", rpId);

  try {
    var result = Process("scripts.hv3.interface.getSpdUrlByName", "解绑仓库");
    var status = result[0];
    var url = result[1];

    if (!status) {
      throw new Error("解绑仓库接口未配置或未启用");
    }
    if (url === "") {
      return Process("scripts.return.Error", null, 400, "未找到spd地址,请检查是否添加spd服务器地址");
    }

    var sdCode = String(rpId);
    var unbindRs = SpdhttpGet(url + "?sdCode=" + sdCode);
    log.Info("强制解绑结果:", unbindRs);

    if ((unbindRs.code && unbindRs.code === 200) || unbindRs.success || (unbindRs.status && unbindRs.status === 200)) {
      log.Info("强制解绑仓库成功");
      return Process("scripts.return.Success", null, "强制解绑仓库成功");
    } else {
      log.Error("强制解绑仓库失败:" + (unbindRs.message || ""));
      return Process("scripts.return.Error", null, 400, "强制解绑仓库失败:" + (unbindRs.message || "未知错误"));
    }
  } catch (error) {
    log.Error("强制解绑仓库失败:%v", error);
    return Process("scripts.return.Error", null, 400, "强制解绑仓库失败:" + error.message);
  }
}

// ============================================================
// 库存查询
// ============================================================

// 获取绑定信息
function getBindingInfo(bindingId) {
  var deviceInfo = null;

  if (bindingId) {
    try {
      deviceInfo = Process("models.hv3.cabinet.smart_cabinet_bind.Find", Number(bindingId), {});
    } catch (e) {
      deviceInfo = null;
    }
    if (!deviceInfo) {
      throw new Error("未找到指定的SPD仓库绑定配置，请检查货柜组维护");
    }
  } else {
    var list = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {}) || [];
    deviceInfo = list[0];
    if (!deviceInfo) {
      throw new Error("请先在货柜组维护中绑定SPD仓库");
    }
  }

  return deviceInfo;
}

// 根据院内码获取耗材信息
function queryStock(rfids, bindingId) {
  try {
    var result = Process("scripts.hv3.interface.getSpdUrlByName", "唯一码查询");
    var status = result[0];
    var url = result[1];

    if (!status) {
      return Process("scripts.return.Error", null, 404, "请求失败,请先配置spd服务器地址");
    }
    if (!url) {
      return Process("scripts.return.Error", null, 404, "请求失败,请先配置spd服务器地址");
    }
    if (!rfids || typeof rfids !== "string") {
      return Process("scripts.return.Error", null, 400, "格式错误:参数rfids不能为空且必须是字符串类型");
    }

    // 获取绑定的SPD仓库信息
    var deviceInfo = getBindingInfo(bindingId);
    var sn = deviceInfo.rpId ? String(parseInt(deviceInfo.rpId, 10)) : "";
    var groupType = deviceInfo.groupType || "";

    if (sn === "") {
      throw new Error("请先绑定仓库，并设置设备唯一码(rpId)");
    }
    if (groupType === "") {
      throw new Error("分组方式为空，分组方式 1-子码 2-院内码");
    }

    var body = {
      rfids: rfids,
      sn: sn,
      groupType: groupType
    };

    var res = SpdhttpPost(body, url, "application/x-www-form-urlencoded");

    if (res.code === 200 && res.success !== false && res.data) {
      log.Info("院内码获取耗材信息成功");
      var data = {
        items: res.data.data ? res.data.data : res.data
      };
      return Process("scripts.return.Success", data, "院内码获取耗材信息成功");
    } else {
      log.Error("院内码获取耗材信息失败");
      return Process("scripts.return.Error", null, 400, res.message || "院内码获取耗材信息失败");
    }

  } catch (e) {
    log.Error("院内码获取耗材信息失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, "异常：" + e.message);
  }
}

// 申领单提交到spd
function sentApplyOrderToSpd(params) {
  var result = Process("scripts.hv3.interface.getSpdUrlByName", "spd地址");
  var url = result[1];
  url = url + "/admin/foreign/apply/add";
  return SpdhttpPost(params, url);
}

// ============================================================
// HTTP 工具函数
// ============================================================

// 诺浦 HTTP POST 请求
function SpdhttpPost(params, url, contentType) {
  var body = params;
  console.log("spd请求地址", url);
  log.Info("spd请求URL", url);
  log.Info("spd请求参数", body);

  if (!body) {
    throw new Error("参数不能为空");
  }

  var headers = {
    "Content-Type": contentType || "application/json"
  };

  try {
    var response = Process("http.post", url, body, null, null, headers);


    if (response && response.code == 200 && response.data && response.data.success!==false && !(Number(response.data.resultCode)>=400) && !(Number(response.data.code)>=400) && !(Number(response.data.status)>=400)) {
      return {
        message: response.data.resultMsg,
        success: response.data.resultSuccess,
        code: 200,
        data: response.data.resultOBJ
      };
    } else {
      log.Error("SPD接口调用失败: " + (response ? response.message : "") + ", " + url);
      throw new Error((response ? response.message : "") || "SPD接口调用失败");
    }
  } catch (error) {
    log.Error("SPD接口调用异常或超时: " + error + ", " + url);
    throw error;
  }
}

// 诺浦 HTTP GET 请求
function SpdhttpGet(url) {
  console.log("spd请求地址", url);
  log.Info("spd请求URL", url);

  var headers = {
    "Content-Type": "application/json"
  };

  try {
    var response = Process("http.get", url, null, null, null, headers);
    log.Info("spd请求结果", response);

    if (response && response.code == 200) {
      return {
        message: response.data.resultMsg,
        success: response.data.resultSuccess,
        status: 200,
        data: response.data.resultOBJ
      };
    } else {
      log.Error("SPD接口调用失败: " + (response ? response.message : "") + ", " + url);
      throw new Error((response ? response.message : "") || "SPD接口调用失败");
    }
  } catch (error) {
    log.Error("SPD接口调用异常或超时: " + error + ", " + url);
    throw error;
  }
}
