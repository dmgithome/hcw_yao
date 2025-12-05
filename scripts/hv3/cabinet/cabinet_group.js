// 货柜组相关操作
// 货柜组和科室是一对一的关系
// 一个科室只能有一个货柜组

// 修改货柜组信息
// sdCode统一使用rpId，不再独立维护
function updateCabinetGroup(params) {
  try {
    // 准备更新字段
    const updateFields = {};

    // 根据参数存在性构建更新字段
    if (params.name) updateFields.name = params.name;
    if (params.rpName !== undefined) updateFields.rpName = params.rpName;
    if (params.rpId !== undefined) updateFields.rpId = (params.rpId === null ? "" : params.rpId);
    if (params.sdIp) updateFields.sdIp = params.sdIp;
    if (params.addressIP) updateFields.addressIP = params.addressIP;
    if (params.deptCode) updateFields.deptCode = params.deptCode;

    // 获取当前绑定信息
    let [cabinetGroupInfo] = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    );

    // 如果没有记录，则自动创建一条
    if (!cabinetGroupInfo) {
      const newId = Process("models.hv3.cabinet.smart_cabinet_bind.Create", {
        name: params.name || "",
        rpName: params.rpName || "",
        rpId: params.rpId || "",
        sdIp: params.sdIp || "",
        sdType: params.sdType || 1,
        addressIP: params.addressIP || "",
        depID: params.depID || 1,
        groupType: params.groupType || 2
      });
      const [newInfo] = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {
        wheres: [{ column: "id", value: newId }]
      });
      return Process("scripts.return.Success", newInfo, "创建成功");
    }

    // 当仓库信息变更时处理解绑/绑定（仅当前端明确传了rpId参数时才处理）
    const rpIdChanged = params.rpId !== undefined && String(cabinetGroupInfo.rpId || '') !== String(params.rpId || '');
    const rpNameChanged = params.rpName !== undefined && cabinetGroupInfo.rpName !== params.rpName;
    if (cabinetGroupInfo && (rpIdChanged || rpNameChanged)) {
      // 需要判断cabinetGroupInfo.rpId是否有效，有效则先解绑
      if (cabinetGroupInfo.rpId && cabinetGroupInfo.rpId !== 0 && cabinetGroupInfo.rpId !== "") {
        // 解绑仓库，使用rpId作为sdCode
        let rs = Process(
          "scripts.hv3.spd.spd.unbindRepository",
          String(cabinetGroupInfo.rpId)
        );
        if (rs.status !== 200) {
          throw new Error(`解绑仓库失败: ${rs.message}`);
        }
      }
      // 仅当新 rpId 有效时才执行绑定；否则视为纯解绑
      if (params.rpId !== undefined && params.rpId !== null && String(params.rpId) !== "") {
        // 获取后端服务器IP：优先使用前端传来的sdIp，其次使用已存储的值，最后使用默认值
        const sdIp = params.sdIp || cabinetGroupInfo.sdIp || "127.0.0.1";

        // 绑定仓库，sdCode使用rpId
        let bindRs = Process(
          "scripts.hv3.spd.spd.bindRepository",
          params.rpId,
          String(params.rpId),  // sdCode = rpId
          sdIp,
          params.sdType || 1,
          params.rpName
        );

        if (bindRs && bindRs.status !== 200) {
          throw new Error(`绑定仓库失败: ${bindRs.message}`);
        }
      }
    }

    // 新口径：不在货柜组流程中维护或创建科室信息

    // 执行智能柜绑定信息更新（仅当有字段变更时）
    if (Object.keys(updateFields).length > 0) {
      Process(
        "models.hv3.cabinet.smart_cabinet_bind.update",
        cabinetGroupInfo.id,
        updateFields
      );
    }



    // 获取完整更新后的信息
    const [updatedInfo] = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {});

    return Process(
      "scripts.return.Success",
      {
        ...updatedInfo,
        
      },
      "更新成功"
    );
  } catch (e) {
    log.Error("更新失败:", e.message);
    console.log("更新失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// 获取货柜组信息和部门信息
function getCabinetGroupAndDepartment() {
  try {
    // 查询智能柜绑定信息
    let cabinetGroupInfo = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {
        withs: {
          dept: {
            select: ["name", "address"],
          },
        },
      }
    ); // 假设ID为1，根据实际情况调整

    if (cabinetGroupInfo.length === 0) {
      return Process("scripts.return.Success", "暂无货柜组信息", "请求成功"); // 返回空数组
    }

    return Process("scripts.return.Success", cabinetGroupInfo[0], "请求成功");
  } catch (e) {
    console.log("获取失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// 获取货柜组信息
function getCabinetGroupList() {
  try {
    // 查询智能柜绑定信息
    let cabinetGroupInfo = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    );
    if (cabinetGroupInfo.length === 0) {
      return Process("scripts.return.Success", "暂无货柜组信息", "请求成功"); // 返回空数组
    }

    return Process("scripts.return.Success", cabinetGroupInfo[0], "请求成功");
  } catch (e) {
    console.log("获取失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// 获取科室信息
function getDepartment() {
  try {
    // 清理：货柜组不再提供科室获取
    return Process("scripts.return.Success", null, "请求成功");
  } catch (e) {
    console.log("获取失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}
// 获取货柜组绑定的设备标识（使用rpId作为sdCode）
function getBindSdCode() {
  let cabinetGroup = Process(
    "models.hv3.cabinet.smart_cabinet_bind.Get",
    {}
  )[0];
  if (!cabinetGroup || !cabinetGroup.rpId) {
    throw new Error("未绑定SPD仓库，无法获取设备标识");
  }
  return String(cabinetGroup.rpId);
}


// 从spd 获取科室信息
function getDepartmentInfoFromSpd() {
  try {
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取科室信息");

    if (!status) {
      throw new Error("所有仓库未配置或未启用");
    }

    // 获取sdCode
    let sdCode = getBindSdCode();

    let params = {
      sdCode: sdCode, // 替换为实际的sdCode
    };
    if (spdtype === 1) {
      // 第三方

      let rs = Process("scripts.hv3.spd.spd.SpdhttpPost2", params,url);
      return Process("scripts.return.Success", rs.data, "请求成功");
    }
    return Process("scripts.return.Error", null, 404, `获取科室信息异常:不支持当前从spd获取科室信息，请检查系统配置是否正确`);
  } catch (e) {
    console.log("获取失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// 导入第三方接口信息方法
function importSpdInterface() {
  try {
    let data = [
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 1,
        "interfaceChineseName": "地址",
        "interfaceName": "spd地址",
        "status": "enable",
        "type": "spdAddress",
        "updated_at": "2025-07-30 01:44:04",
        "value": "http://192.168.40.118:9999/SPD-API"
      },
            {
        "created_at": "2025-07-28 11:12:37",
        "id": 2,
        "interfaceChineseName": "获取所有仓库列表",
        "interfaceName": "所有仓库",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-30 01:45:37",
        "value": "/Repository/get"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 3,
        "interfaceChineseName": "绑定仓库",
        "interfaceName": "绑定仓库",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:11:39",
        "value": "/Repository/bind"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 4,
        "interfaceChineseName": "解绑仓库",
        "interfaceName": "解绑仓库",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:11:51",
        "value": "/Repository/unbind"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 5,
        "interfaceChineseName": "获取上架单",
        "interfaceName": "获取上架单",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:11:22",
        "value": "/out/order/detail"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 6,
        "interfaceChineseName": "获取退库单",
        "interfaceName": "获取退库单",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:11:10",
        "value": "/return/order/detail"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 7,
        "interfaceChineseName": "获取所有在用耗材字典",
        "interfaceName": "耗材字典", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:09:50",
        "value": "/listGoods"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 8,
        "interfaceChineseName": "获取消耗单",
        "interfaceName": "获取消耗单",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:11:01",
        "value": "/ConsumeList"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 9,
        "interfaceChineseName": "根据耗材唯一码获取耗材信息",
        "interfaceName": "唯一码查询", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:08",
        "value": "/QueryStock"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 10,
        "interfaceChineseName": "获取所有科室信息",
        "interfaceName": "获取科室信息", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:08",
        "value": "/Repository/getAllDept"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 11,
        "interfaceChineseName": "获取手术与患者列表",
        "interfaceName": "获取手术与患者信息列表", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:08",
        "value": "/operationList"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 12,
        "interfaceChineseName": "科室申领",
        "interfaceName": "科室申领",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:21",
        "value": "/apply/add"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 13,
        "interfaceChineseName": "提交无单入库记录",
        "interfaceName": "提交无单入库", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-30 06:51:07",
        "value": "/device/inbound"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 14,
        "interfaceChineseName": "提交无单退库",
        "interfaceName": "提交无单退库",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-30 06:49:59",
        "value": "/device/outbound"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 15,
        "interfaceChineseName": "提交取用归还记录",
        "interfaceName": "提交取用归还", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/takeAndeReturnRecords"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 16,
        "interfaceChineseName": "取用归还确认记录异常反馈",
        "interfaceName": "提交异常确认单", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/feedback"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 17,
        "interfaceChineseName": "库存盘点异常反馈",
        "interfaceName": "提交盘点数据异常反馈", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/invertoryException"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 18,
        "interfaceChineseName": "提交有单入库上架记录",
        "interfaceName": "提交有单入库", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/inboundOrder"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 19,
        "interfaceChineseName": "提交有单退库记录",
        "interfaceName": "提交有单退库", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/outboundOrder"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 20,
        "interfaceChineseName": "提交手术耗材取用记录",
        "interfaceName": "提交手术取用归还记录", 
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/surgeryTakeRecord"
      }
    ]

    Process("models.hv3.interface.interface.eachSave",data)

  } catch (e) {
    console.log("导入第三方接口信息失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}
