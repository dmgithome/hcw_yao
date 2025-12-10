// 货柜组相关操作
// 支持多个货柜组（SmartCabinetBinding），每个货柜组绑定一个SPD仓库

// ============ 工具函数 ============

// 规范化 rpId：确保是干净的整数字符串格式（"5" 而非 "5.0"）
function normalizeRpId(rpId) {
  if (rpId === null || rpId === undefined || rpId === "") return "";
  const num = parseInt(rpId, 10);
  return isNaN(num) ? String(rpId) : String(num);
}

// 判断 rpId 是否有效
function isValidRpId(rpId) {
  return rpId && rpId !== "" && rpId !== "0" && rpId !== 0;
}

// 获取货柜组（按ID或取第一条）
function getCabinetGroup(id) {
  if (id) {
    return Process("models.hv3.cabinet.smart_cabinet_bind.Find", Number(id), {});
  }
  const list = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {}) || [];
  return list[0] || null;
}

// ============ 核心业务函数 ============

// 创建货柜组
function createCabinetGroup(params) {
  try {
    if (!params.name || !params.name.trim()) {
      return Process("scripts.return.Error", null, 400, "货柜组名称不能为空");
    }

    const newId = Process("models.hv3.cabinet.smart_cabinet_bind.Create", {
      name: params.name.trim(),
      rpName: params.rpName || "",
      rpId: normalizeRpId(params.rpId),
      sdIp: params.sdIp || "",
      sdType: params.sdType || 1,
      addressIP: params.addressIP || "",
      depID: params.depID || 1,
      groupType: params.groupType || 2
    });

    const newInfo = Process("models.hv3.cabinet.smart_cabinet_bind.Find", newId, {});
    return Process("scripts.return.Success", newInfo, "创建成功");
  } catch (e) {
    log.Error("创建货柜组失败:", e.message);
    return Process("scripts.return.Error", null, 500, `创建失败: ${e.message}`);
  }
}

// 修改货柜组信息
function updateCabinetGroup(params) {
  try {
    // 1. 获取现有记录
    let group = getCabinetGroup(params.id);

    // 没有记录则创建
    if (!group) {
      return createCabinetGroup(params);
    }

    // 2. 处理 SPD 仓库变更
    const oldRpId = normalizeRpId(group.rpId);
    const newRpId = params.rpId !== undefined ? normalizeRpId(params.rpId) : oldRpId;
    const rpIdChanged = oldRpId !== newRpId;

    if (rpIdChanged) {
      // 先解绑旧仓库
      if (isValidRpId(oldRpId)) {
        const rs = Process("scripts.hv3.spd.spd.unbindRepository", oldRpId);
        if (rs.status !== 200) {
          throw new Error(`解绑仓库失败: ${rs.message}`);
        }
      }
      // 再绑定新仓库
      if (isValidRpId(newRpId)) {
        const sdIp = params.sdIp || group.sdIp || "127.0.0.1";
        const bindRs = Process(
          "scripts.hv3.spd.spd.bindRepository",
          newRpId, newRpId, sdIp, params.sdType || 1, params.rpName
        );
        if (bindRs && bindRs.status !== 200) {
          throw new Error(`绑定仓库失败: ${bindRs.message}`);
        }
      }
    }

    // 3. 更新数据库字段
    const updateFields = {};
    if (params.name !== undefined) updateFields.name = params.name;
    if (params.rpName !== undefined) updateFields.rpName = params.rpName;
    if (params.rpId !== undefined) updateFields.rpId = newRpId;
    if (params.sdIp) updateFields.sdIp = params.sdIp;
    if (params.addressIP) updateFields.addressIP = params.addressIP;
    if (params.deptCode) updateFields.deptCode = params.deptCode;
    if (params.groupType !== undefined) updateFields.groupType = params.groupType;

    if (Object.keys(updateFields).length > 0) {
      Process("models.hv3.cabinet.smart_cabinet_bind.update", group.id, updateFields);
    }

    const updatedInfo = Process("models.hv3.cabinet.smart_cabinet_bind.Find", group.id, {});
    return Process("scripts.return.Success", updatedInfo, "更新成功");
  } catch (e) {
    log.Error("更新失败:", e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 删除货柜组
function deleteCabinetGroup(id) {
  try {
    if (!id) {
      return Process("scripts.return.Error", null, 400, "请传入货柜组ID");
    }

    const group = Process("models.hv3.cabinet.smart_cabinet_bind.Find", Number(id), {});
    if (!group) {
      return Process("scripts.return.Error", null, 404, "货柜组不存在");
    }

    // 解绑 SPD 仓库（失败不阻塞删除）
    const rpId = normalizeRpId(group.rpId);
    if (isValidRpId(rpId)) {
      try {
        Process("scripts.hv3.spd.spd.unbindRepository", rpId);
      } catch (e) {
        log.Error("解绑SPD仓库失败:", e.message);
      }
    }

    Process("models.hv3.cabinet.smart_cabinet_bind.Delete", Number(id));
    return Process("scripts.return.Success", null, "删除成功");
  } catch (e) {
    log.Error("删除货柜组失败:", e.message);
    return Process("scripts.return.Error", null, 500, `删除失败: ${e.message}`);
  }
}

// ============ 查询函数 ============

// 获取货柜组信息和部门信息
function getCabinetGroupAndDepartment() {
  try {
    const list = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {
      withs: { dept: { select: ["name", "address"] } }
    });
    if (!list || list.length === 0) {
      return Process("scripts.return.Success", null, "暂无货柜组信息");
    }
    return Process("scripts.return.Success", list[0], "请求成功");
  } catch (e) {
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 获取货柜组列表
function getCabinetGroupList() {
  try {
    const list = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {}) || [];
    return Process("scripts.return.Success", list, list.length ? "请求成功" : "暂无货柜组信息");
  } catch (e) {
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 获取耗材屋可用的SPD仓库列表
function getSpdRepositories() {
  try {
    const list = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {}) || [];
    const data = list.map(item => ({
      id: item.id,
      rpId: item.rpId,
      rpName: item.rpName,
      groupType: item.groupType,
      sdIp: item.sdIp,
      sdType: item.sdType
    }));
    return Process("scripts.return.Success", data, data.length ? "请求成功" : "暂无SPD仓库配置");
  } catch (e) {
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 获取科室信息（已废弃）
function getDepartment() {
  return Process("scripts.return.Success", null, "请求成功");
}

// 获取货柜组绑定的设备标识
function getBindSdCode() {
  const group = getCabinetGroup(null);
  if (!group || !group.rpId) {
    throw new Error("未绑定SPD仓库，无法获取设备标识");
  }
  return normalizeRpId(group.rpId);
}

// 从SPD获取科室信息
function getDepartmentInfoFromSpd() {
  try {
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取科室信息");
    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }

    if (spdtype !== 1) {
      return Process("scripts.return.Error", null, 404, "不支持当前从spd获取科室信息，请检查系统配置");
    }

    const sdCode = getBindSdCode();
    const rs = Process("scripts.hv3.spd.spd.SpdhttpPost2", { sdCode }, url);
    return Process("scripts.return.Success", rs.data, "请求成功");
  } catch (e) {
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// ============ 数据导入 ============

// 导入第三方接口信息
function importSpdInterface() {
  try {
    const data = [
      { id: 1, interfaceChineseName: "地址", interfaceName: "spd地址", status: "enable", type: "spdAddress", value: "http://192.168.40.118:9999/SPD-API" },
      { id: 2, interfaceChineseName: "获取所有仓库列表", interfaceName: "所有仓库", status: "enable", type: "spd", value: "/Repository/get" },
      { id: 3, interfaceChineseName: "绑定仓库", interfaceName: "绑定仓库", status: "enable", type: "spd", value: "/Repository/bind" },
      { id: 4, interfaceChineseName: "解绑仓库", interfaceName: "解绑仓库", status: "enable", type: "spd", value: "/Repository/unbind" },
      { id: 5, interfaceChineseName: "获取上架单", interfaceName: "获取上架单", status: "enable", type: "spd", value: "/out/order/detail" },
      { id: 6, interfaceChineseName: "获取退库单", interfaceName: "获取退库单", status: "enable", type: "spd", value: "/return/order/detail" },
      { id: 7, interfaceChineseName: "获取所有在用耗材字典", interfaceName: "耗材字典", status: "enable", type: "spd", value: "/listGoods" },
      { id: 8, interfaceChineseName: "获取消耗单", interfaceName: "获取消耗单", status: "enable", type: "spd", value: "/ConsumeList" },
      { id: 9, interfaceChineseName: "根据耗材唯一码获取耗材信息", interfaceName: "唯一码查询", status: "enable", type: "spd", value: "/QueryStock" },
      { id: 10, interfaceChineseName: "获取所有科室信息", interfaceName: "获取科室信息", status: "enable", type: "spd", value: "/Repository/getAllDept" },
      { id: 11, interfaceChineseName: "获取手术与患者列表", interfaceName: "获取手术与患者信息列表", status: "enable", type: "spd", value: "/operationList" },
      { id: 12, interfaceChineseName: "科室申领", interfaceName: "科室申领", status: "enable", type: "spd", value: "/apply/add" },
      { id: 13, interfaceChineseName: "提交无单入库记录", interfaceName: "提交无单入库", status: "enable", type: "spd", value: "/device/inbound" },
      { id: 14, interfaceChineseName: "提交无单退库", interfaceName: "提交无单退库", status: "enable", type: "spd", value: "/device/outbound" },
      { id: 15, interfaceChineseName: "提交取用归还记录", interfaceName: "提交取用归还", status: "enable", type: "spd", value: "/device/takeAndeReturnRecords" },
      { id: 16, interfaceChineseName: "取用归还确认记录异常反馈", interfaceName: "提交异常确认单", status: "enable", type: "spd", value: "/device/feedback" },
      { id: 17, interfaceChineseName: "库存盘点异常反馈", interfaceName: "提交盘点数据异常反馈", status: "enable", type: "spd", value: "/invertoryException" },
      { id: 18, interfaceChineseName: "提交有单入库上架记录", interfaceName: "提交有单入库", status: "enable", type: "spd", value: "/device/inboundOrder" },
      { id: 19, interfaceChineseName: "提交有单退库记录", interfaceName: "提交有单退库", status: "enable", type: "spd", value: "/device/outboundOrder" },
      { id: 20, interfaceChineseName: "提交手术耗材取用记录", interfaceName: "提交手术取用归还记录", status: "enable", type: "spd", value: "/device/surgeryTakeRecord" }
    ];
    Process("models.hv3.interface.interface.eachSave", data);
    return Process("scripts.return.Success", null, "导入成功");
  } catch (e) {
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}
