// 货柜组相关操作
// 货柜组和科室是一对一的关系
// 一个科室只能有一个货柜组

// 修改货柜组信息
function updateCabinetGroup(params) {
  try {
    // 准备更新字段
    const updateFields = {};
    if (!params.sdCode) {
      // 随机生成一个12位的(随机数加字母加符号)，用于
      params.sdCode =
        Math.random().toString(36).substring(2, 14) +
        Math.random().toString(36).substring(2, 14);
    }

    // 根据参数存在性构建更新字段
    if (params.name) updateFields.name = params.name;
    if (params.rpName) updateFields.rpName = params.rpName;
    if (params.rpId !== undefined) updateFields.rpId = params.rpId;
    if (params.addressIP) updateFields.addressIP = params.addressIP;
    if (params.sdCode) updateFields.sdCode = params.sdCode;
    if (params.deptCode) updateFields.deptCode = params.deptCode;


    // 获取当前绑定信息
    let [cabinetGroupInfo] = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    );

    // 当仓库信息变更时处理解绑/绑定
    if (
      cabinetGroupInfo &&
      (cabinetGroupInfo.rpId !== params.rpId ||
        cabinetGroupInfo.rpName !== params.rpName || (params.sdCode !== cabinetGroupInfo.sdCode && cabinetGroupInfo.rpId && cabinetGroupInfo.rpId !== 0))
    ) {
      // 需要判断cabinetGroupInfo.rpId =0，如果是解绑，不是则不需要调用解绑接口
      if (cabinetGroupInfo.rpId !== 0 && cabinetGroupInfo.rpId !== "") {
        // 解绑仓库
        let rs = Process(
          "scripts.hv3.spd.spd.unbindRepository",
          cabinetGroupInfo.sdCode
        ); // 假设sdCode是仓库的唯一标识
        if (rs.status !== 200) {
          throw new Error(`解绑仓库失败: ${rs.message}`);
        }
      }

      // 获取主柜地址
      let mainCabinetInfo = Process("models.hv3.cabinet.cabinet.Get", {
        wheres: [
          { column: "type", value: "main" }, // 根据条件筛选
        ],
      })[0];
      if (!mainCabinetInfo) {
        throw new Error(`未找到主柜信息,请先添加或设置主柜`);
      }

      let bindRs = Process(
        "scripts.hv3.spd.spd.bindRepository",
        params.rpId,
        params.sdCode,
        mainCabinetInfo.ipAddress,
        params.sdType || 1,
        params.rpName
      ); // 默认类型为1(RFID柜)

      if (bindRs && bindRs.status !== 200) {
        throw new Error(`绑定仓库失败: ${bindRs.message}`);
      }
    }

    // 更新部门信息（通过withs关联自动更新）
    const deptUpdate = {};
    if (params.deptName) deptUpdate.name = params.deptName;
    if (params.deptAddress) deptUpdate.address = params.deptAddress;
    if (params.deptCode) deptUpdate.code = params.deptCode;
    console.log("deptUpdate", params.deptCode);

    

    if (Object.keys(deptUpdate).length > 0) {
     let _rs= Process("models.admin.dept.update", cabinetGroupInfo.depID, deptUpdate);
     console.error("_rs", _rs,deptUpdate,cabinetGroupInfo.depID);


    }

    // 执行智能柜绑定信息更新
    let rs = Process(
      "models.hv3.cabinet.smart_cabinet_bind.update",
      cabinetGroupInfo.id, // 使用真实ID代替硬编码
      updateFields
    );



    // 获取完整更新后的信息
    const [updatedInfo] = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {
      withs: {
        dept: {
          select: ["name", "address"],
        },
      },
    });

    return Process(
      "scripts.return.Success",
      {
        ...updatedInfo,
        deptName: updatedInfo.dept?.name,
        deptAddress: updatedInfo.dept?.address,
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
    let rs = Process("models.admin.dept.Get", {
      select: ["id", "name", "address", "status"],
    });
    return Process("scripts.return.Success", rs[0], "请求成功");
  } catch (e) {
    console.log("获取失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}
//获取货柜组绑定的sdCode
/**
 * 获取智能柜绑定的供应商代码（SD Code）
 * 该函数用于获取当前智能柜系统绑定的供应商标识码
 * SD Code是与SPD（Supply Chain Management）系统对接时的关键标识
 * 
 * @returns {string} sdCode - 供应商代码，用于SPD系统数据交互
 * @throws {Error} 当未找到绑定信息或sdCode为空时抛出异常
 */
function getBindSdCode() {
  // 1. 查询智能柜绑定配置表，获取第一条绑定记录
  // 通常一个智能柜系统只绑定一个供应商
  let cabinetGroup = Process(
    "models.hv3.cabinet.smart_cabinet_bind.Get",
    {}
  )[0];
  
  // 2. 验证绑定信息的有效性
  // 确保存在绑定记录且包含有效的sdCode
  if (!cabinetGroup || !cabinetGroup.sdCode) {
    throw new Error("未查询到智能柜绑定信息");
  }
  
  // 3. 返回供应商代码，用于后续SPD系统交互
  return cabinetGroup.sdCode;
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
        "value": "http://101.43.232.197:8081/SPD-API"
      },
            {
        "created_at": "2025-07-28 11:12:37",
        "id": 2,
        "interfaceChineseName": "获取所有仓库列表",
        "interfaceName": "获取所有仓库列表",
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
        "interfaceName": "获取所有在用耗材字典",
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
        "interfaceName": "根据耗材唯一码获取耗材信息",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:08",
        "value": "/QueryStock"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 10,
        "interfaceChineseName": "获取所有科室信息",
        "interfaceName": "获取所有科室信息",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:08",
        "value": "/Repository/getAllDept"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 11,
        "interfaceChineseName": "获取手术与患者列表",
        "interfaceName": "获取手术与患者列表",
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
        "interfaceName": "提交无单入库记录",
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
        "interfaceName": "提交取用归还记录",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/takeAndeReturnRecords"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 16,
        "interfaceChineseName": "取用归还确认记录异常反馈",
        "interfaceName": "取用归还确认记录异常反馈",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/feedback"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 17,
        "interfaceChineseName": "库存盘点异常反馈",
        "interfaceName": "库存盘点异常反馈",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/invertoryException"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 18,
        "interfaceChineseName": "提交有单入库上架记录",
        "interfaceName": "提交有单入库上架记录",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/inboundOrder"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 19,
        "interfaceChineseName": "提交有单退库记录",
        "interfaceName": "提交有单退库记录",
        "status": "enable",
        "type": "spd",
        "updated_at": "2025-07-28 11:10:45",
        "value": "/device/outboundOrder"
      },
      {
        "created_at": "2025-07-10 21:44:29",
        "id": 20,
        "interfaceChineseName": "提交手术耗材取用记录",
        "interfaceName": "提交手术耗材取用记录",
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