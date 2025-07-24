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

    // 获取当前绑定信息
    let [cabinetGroupInfo] = Process(
      "models.hv3.cabinet.smart_cabinet_bind.Get",
      {}
    );

    // 当仓库信息变更时处理解绑/绑定
    if (
      cabinetGroupInfo &&
      (cabinetGroupInfo.rpId !== params.rpId ||
        cabinetGroupInfo.rpName !== params.rpName || (params.sdCode!== cabinetGroupInfo.sdCode && cabinetGroupInfo.rpId && cabinetGroupInfo.rpId!== 0 ))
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
      console.log(
        mainCabinetInfo,
        Number(params.rpId),
        params.sdCode,
        mainCabinetInfo.ipAddress,
        params.sdType || 1
      );

      let bindRs = Process(
        "scripts.hv3.spd.spd.bindRepository",
        Number(params.rpId),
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
    if (Object.keys(deptUpdate).length > 0) {
      Process("models.admin.dept.update", cabinetGroupInfo.depID, deptUpdate);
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
function getBindSdCode(){
  let cabinetGroup = Process(
    "models.hv3.cabinet.smart_cabinet_bind.Get",
    {}
  )[0];
  if (!cabinetGroup || !cabinetGroup.sdCode) {
    throw new Error("未查询到智能柜绑定信息");
  }
  return cabinetGroup.sdCode;
}
