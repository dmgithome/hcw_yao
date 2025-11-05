

// 从spd 获取手术与患者列表
function getSurgeryAndPatientListFromSpd() {
  try {
    // 获取手术与患者列表接口的URL和配置
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取手术与患者信息列表");

    if (!status) {
      throw new Error("未配置手术与患者信息列表接口");

    }

    // 获取sdCode
    let sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
    if (!sdCode) {
      throw new Error("未配置sdCode");
    }

    // 构造请求参数
    let params = {
      sdCode: sdCode,
      // 可以根据实际需求添加其他参数
      // 例如: date: new Date().toISOString().split('T')[0] // 获取今天的日期
    };

    if (spdtype === 1) {
      // 第三方接口处理
    //   SpdhttpPost2(params, url);
      let rs = Process("scripts.hv3.spd.spd.SpdhttpPost2", params,url);
      return Process("scripts.return.Success", rs.data, "请求成功");
    }

    return Process("scripts.return.Error", null, 404, `获取手术与患者列表异常:不支持当前从spd获取手术与患者列表，请检查系统配置是否正确`);
  } catch (e) {
    console.log("获取手术与患者列表失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}


// 耗材屋——获取术间信息列表
function getOperatingRoomList() {
  try {
    // 从operating_room表查询所有术间信息
    const surgeryRooms = Process("models.hv3.surgery.operating_room.Get", {
      select: ["id", "name"],
      wheres: [
        { column: "is_deleted", value: false }
      ],
      orders: [{ column: "id", type: "asc" }]
    });
    
    return Process("scripts.return.Success", surgeryRooms, "获取术间信息列表成功");
  } catch (e) {
    console.log("获取术间信息列表失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}


//新增术间信息
function addOperatingRoom(params) {
  try {
    console.log("user",params)
    if (!params || !params.name) {
      throw new Error("缺少必要参数 name");
    }
    // 检查名称是否已存在
    const existingRoom = Process("models.hv3.surgery.operating_room.Get", {
       wheres: [
          { column: "name", value: params.name },
        ]
    });
    if (existingRoom.length > 0) {
      throw new Error("术间名称已存在");
    }
    
    // 创建新记录
    const result = Process("models.hv3.surgery.operating_room.Create", {
      name: params.name,
      is_deleted: false
    });
    return Process("scripts.return.Success", result, "新增术间信息成功");
  } catch (e) {
    console.log("新增术间信息失败:", e.message);
    return Process("scripts.return.Error", null, 400, `新增术间信息失败: ${e.message}`);
  }
}

// 更新术间信息
function updateOperatingRoom(params) {
  try {
    if (!params || !params.id) {
      throw new Error("缺少必要参数 id");
    }
    if (!params.name) {
      throw new Error("缺少必要参数 name");
    }

    // 检查是否存在同名（排除自身）
    const dupList = Process("models.hv3.surgery.operating_room.Get", {
      wheres: [ { column: "name", value: params.name } ]
    });
    const dup = dupList && dupList.find && dupList.find(r => r.id !== params.id);
    if (dup) {
      throw new Error("术间名称已存在");
    }

    const rs = Process("models.hv3.surgery.operating_room.Update", params.id, {
      name: params.name
    });
    return Process("scripts.return.Success", rs, "更新术间信息成功");
  } catch (e) {
    console.log("更新术间信息失败:", e.message);
    return Process("scripts.return.Error", null, 400, `更新术间信息失败: ${e.message}`);
  }
}

// 软删除术间信息
function deleteOperatingRoom(params) {
  try {
    if (!params || !params.id) {
      throw new Error("缺少必要参数 id");
    }
    const rs = Process("models.hv3.surgery.operating_room.Update", params.id, {
      is_deleted: true
    });
    return Process("scripts.return.Success", rs, "删除术间信息成功（软删除）");
  } catch (e) {
    console.log("删除术间信息失败:", e.message);
    return Process("scripts.return.Error", null, 400, `删除术间信息失败: ${e.message}`);
  }
}

// 测试：填充术间信息表数据
function testInsertIntraoperativeInformation() {
  try {
    // 测试数据（仅包含name字段，id会自动生成）
    const columns = ["name"];
    const values = [
      ["术间1"],
      ["术间2"]
    ];
    
    // 正确传递两个参数：columns和values
    const result = Process("models.hv3.surgery.operating_room.Insert", columns, values);
    return Process("scripts.return.Success", result, `成功插入 ${values.length} 条术间测试数据`);
  } catch (e) {
    console.log("测试数据插入失败:", e.message);
    return Process("scripts.return.Error", null, 500, `测试数据插入失败: ${e.message}`);
  }
}
