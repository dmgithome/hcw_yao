/**
 * 业务设置相关内容
 */

// 获取业务设置信息
function getBusinessSetting() {
  try {
    // 从模型获取业务设置数据（默认ID为1）
    const data = Process("models.hv3.setting.business.Get", {
      select: [
        "isShowInventoryResult",
        "onShelfInboundMethod",
        "outboundMethod",
        "isEnableTakeUnreturnWarning",
        "isEnableOverprivilegeWarning",
        "isEnableStockWarning",
        "isEnableExpiryWarning",
        "isEnableAutoApplication",
        "setTakeUnconsumedPromptTime",
      ],
    })[0];

    // 返回标准化成功响应
    return Process(
      "scripts.return.Success",
      {
        ...data,
        // 转换时间字段为天数格式
        setTakeUnconsumedPromptTime: Number(data.setTakeUnconsumedPromptTime),
      },
      "获取成功"
    );
  } catch (e) {
    log.Error("%v", "获取业务设置信息失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 更新业务设置信息
function updateBusinessSetting(params) {
  try {
    const data = {
      ...params,
    };

    // 更新业务设置（默认ID为1）
    const result = Process("models.hv3.setting.business.Update", 1, data);

    // 返回标准化成功响应
    return Process("scripts.return.Success", "设置成功", "请求成功");
  } catch (e) {
    log.Error("%v", "更新业务设置失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 缺省预警时间设置
function setDefaultWarningTime(params) {
  try {
    let { expiryWarningDefaultValue } = params;
    // 更新业务设置（默认ID为1）
    if (!expiryWarningDefaultValue || expiryWarningDefaultValue < 0) {
      return Process("scripts.return.Error", null, 404, "请设置缺省预警时间");
    }
    const result = Process("models.hv3.setting.business.Update", 1, {
      expiryWarningDefaultValue: Number(expiryWarningDefaultValue),
    });

    return Process("scripts.return.Success", "设置成功", "请求成功");
  } catch (e) {
    log.Error("%v", "设置缺省预警时间设置失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 获取缺省预警时间设置
function getDefaultWarningTime() {
  try {
    const data = Process("models.hv3.setting.business.Get", {
      select: ["expiryWarningDefaultValue"],
    })[0];
    if (data) {
      return Process(
        "scripts.return.Success",
        {
          expiryWarningDefaultValue: Number(data.expiryWarningDefaultValue),
        },
        "获取成功"
      );
    }
  } catch (e) {
    log.Error("%v", "获取缺省预警时间设置失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
