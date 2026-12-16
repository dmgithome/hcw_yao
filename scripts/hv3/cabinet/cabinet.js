/**
 * 货柜相关的增删改查操作
 * @author zlr
 */

// 添加或批量添加货柜信息
function addCabinet(params) {
  try {
    // 参数校验
    if (!params.cabinetList || !Array.isArray(params.cabinetList)) {
      return Process(
        "scripts.return.Error",
        "",
        400,
        "参数格式错误：缺少cabinetList数组"
      );
    }

    // 批量创建货柜
    const inserted = [];
    let errorCabinet = [];

    for (const cabinet of params.cabinetList) {
      // 必填字段校验
      if (
        !cabinet.cabinetGroupID ||
        !cabinet.name ||
        !cabinet.ipAddress ||
        !cabinet.macAddress
      ) {
        return Process(
          "scripts.return.Error",
          null,
          400,
          "货柜信息缺少必填字段"
        );
      }

      // 创建货柜记录
      const result = Process("models.hv3.cabinet.cabinet.Save", {
        cabinetGroupID: cabinet.cabinetGroupID,
        name: cabinet.name,
        type: "secondary",
        status: cabinet.status || "offline", // 默认离线状态
        ipAddress: cabinet.ipAddress,
        macAddress: cabinet.macAddress,
      });

      if (result) {
        inserted.push(result);
      } else {
        errorCabinet.push(cabinet);
      }
    }

    return Process(
      "scripts.return.Success",
      {
        count: inserted.length,
        data: inserted,
      },
      `成功创建${inserted.length}个货柜`
    );
  } catch (e) {
    if (e.message.includes("UNIQUE constraint failed")) {
      log.Error("%v", "添加货柜失败,货柜IP或MAC地址已存在:" + e.message);
      return Process(
        "scripts.return.Error",
        null,
        409,
        "添加货柜失败,货柜IP或MAC地址已存在"
      );
    }
    log.Error("%v", "添加货柜失败,失败原因:" + e.message);
    return Process(
      "scripts.return.Error",
      null,
      404,
      "添加货柜失败,失败原因:" + e.message
    );
  }
}

// 根据获取组ID获取货柜信息列表
function getCabinetList(cabinetGroupID) {
  try {
    // 查询所有货柜信息
    const cabinetList = Process("models.hv3.cabinet.cabinet.Get", {
      wheres: [
        { column: "cabinetGroupID", value: cabinetGroupID }, // 根据条件筛选
      ],
      withs: {
        cabinetGroup: {
          query: {
            select: ["id", "name"],
          },
        },
      },
    });

    return Process("scripts.return.Success", cabinetList, "获取货柜列表成功");
  } catch (e) {
    log.Error("%v", "获取货柜信息列表:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 获取所有货柜信息列表
function getAllCabinetList() {
  try {
    // 查询所有货柜信息
    const cabinetList = Process("models.hv3.cabinet.cabinet.Get", {
      withs: {
        cabinetGroup: {
          query: {
            select: ["id", "name"],
          },
        },
      },
    });
    return Process("scripts.return.Success", cabinetList, "获取货柜列表成功");
  } catch (e) {
    log.Error("%v", "获取货柜信息列表:" + e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// SQLite 由同一条 UPDATE 同时提交状态和告警，重试和并发上报都只记录一次。
// 切换 Go 服务时会逐字校验该触发器的定义。
const offlineTrigger = `CREATE TRIGGER hcw_cabinet_offline_v1 AFTER UPDATE OF status ON cabinet
WHEN OLD.status = 'online' AND NEW.status = 'offline'
BEGIN
  INSERT INTO SystemExceptionRecords(cabinetID,time,reason,status,type,position,created_at,updated_at)
  VALUES(NEW.id,datetime('now','+8 hours'),'"设备离线"','400','hardwareCommunicationException',NEW.name,
         datetime('now','+8 hours'),datetime('now','+8 hours'));
END`;

function ensureOfflineTrigger(query) {
  const catalog = "SELECT sql FROM sqlite_master WHERE type='trigger' AND name='hcw_cabinet_offline_v1'";
  const installed = () => query.Get({sql: {stmt: catalog}})[0];
  let row = installed();
  if (!row) {
    query.Run({sql: {stmt: offlineTrigger.replace("CREATE TRIGGER ", "CREATE TRIGGER IF NOT EXISTS ")}});
    row = installed();
  }
  if (!row || row.sql !== offlineTrigger) throw new Error("设备离线触发器定义不匹配");
}

// 登录页也要同步设备状态，只允许更新已登记的 ID 和读卡器对应的一列。
function reportDeviceStatus(params) {
  const {id, macAddress, status} = params || {};
  if (!Number.isSafeInteger(id) || id <= 0 || typeof macAddress !== "string" ||
      !macAddress.trim() || macAddress.length > 255 || !["online", "offline"].includes(status) ||
      Object.keys(params).length !== 3) {
    return Process("scripts.return.Error", null, 400, "设备状态参数错误");
  }
  try {
    const query = new Query("default");
    const args = [id, macAddress];
    const missing = () => Process("scripts.return.Error", null, 404, "设备不存在或标识不匹配");
    if (status === "offline") {
      if (!query.Get({sql: {stmt: "SELECT id FROM cabinet WHERE id=? AND macAddress=?", args}}).length) return missing();
      ensureOfflineTrigger(query);
    }
    const rows = query.Get({sql: {
      stmt: "UPDATE cabinet SET status=? WHERE id=? AND macAddress=? RETURNING id",
      args: [status, id, macAddress]
    }});
    if (!rows.length) return missing();
    return Process("scripts.return.Success", true, "设备状态已同步");
  } catch (error) {
    log.Error("%v", "设备状态同步失败: " + error.message);
    return Process("scripts.return.Error", null, 503, "设备状态同步失败，请重试");
  }
}

// 根据货柜ID 编辑货柜信息
function updateCabinetInfoByID(params) {
  try {
    // 参数校验
    if (!params.id) {
      return Process("scripts.return.Error", null, 400, "请选择要修改的货柜");
    }
    let { id, cabinetGroupID, name, type, status, ipAddress, macAddress } =
      params;

    // 先检查设备是否存在
    const cabinet = Process("models.hv3.cabinet.cabinet.Get", {
      wheres: [
        { column: "id", value: id }, // 根据条件筛选
      ],
    });

    if (!cabinet || cabinet.length === 0) {
      return Process("scripts.return.Error", null, 404, "货柜不存在");
    }

    let updateData = {};
    if (cabinetGroupID) updateData.cabinetGroupID = cabinetGroupID;
    if (name) updateData.name = name;
    if (type) updateData.type = type;
    // 旧 Web 升级前仍使用此入口。
    if (status === "offline") ensureOfflineTrigger(new Query("default"));
    if (status) updateData.status = status;
    if (ipAddress) updateData.ipAddress = ipAddress;
    if (macAddress) updateData.macAddress = macAddress;
    // 更新货柜信息
    const result = Process("models.hv3.cabinet.cabinet.Update", id, updateData);

    return Process(
      "scripts.return.Success",
      `修改ID为 ${id} 货柜信息成功`,
      "更新货柜信息成功"
    );
  } catch (e) {
    log.Error("%v", "根据货柜ID 编辑货柜信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}

// 根据ID删除货柜信息
function deleteCabinet(id) {
  try {
    // 参数校验
    if (!id) {
      throw new Error("参数格式错误：缺少必要字段");
    }
    // 先判断货柜是否存在
    const cabinet = Process("models.hv3.cabinet.cabinet.Get", {
      wheres: [
        { column: "id", value: id }, // 根据条件筛选
      ],
    });

    if (!cabinet || cabinet.length === 0) {
      throw new Error(`货柜ID为 ${id} 不存在`);
    }
    // 盘点当前货柜是否存在未出库耗材
    const inventory = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        { column: "cabinetID", value: id }, // 根据条件筛选
      ],
    });
    if (inventory.length > 0) {
      return Process(
        "scripts.return.Error",
        "",
        404,
        "当前货柜有耗材存放，不能删除"
      );
    }

    // // 删除货柜信息
    const result = Process("models.hv3.cabinet.cabinet.Destroy", id);
    console.log("cabinet", cabinet);

    return Process(
      "scripts.return.Success",
      `货柜：${cabinet[0].name}被删除`,
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "根据ID删除货柜信息:" + e.message);
    return Process(
      "scripts.return.Error",
      null,
      404,
      "删除货柜失败，因为：" + e.message
    );
  }
}

// 设置为主柜 -
function setMainCabinet(newMainCabinetId) {
  try {
    // 参数校验
    if (!newMainCabinetId) {
      throw new Error("参数格式错误：缺少必要字段");
    }
    // 将别的柜子设置未副柜
    const cabinet = Process(
      "models.hv3.cabinet.cabinet.updatewhere",
      {
        wheres: [
          { column: "type", value: "main" }, // 根据条件筛选
        ],
      },
      { type: "secondary" }
    );

    // 将新的柜子设置为主柜
    const result = Process(
      "models.hv3.cabinet.cabinet.update",
      newMainCabinetId,
      { type: "main" }
    );

    return Process(
      "scripts.return.Success",
      `货柜ID为${newMainCabinetId} 已设置为主柜`,
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "设置主柜异常:" + e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

// 获取货柜数据（下拉选择）
function getCabinetSelectData() {
  try {
    // 查询所有货柜信息
    const cabinetList = Process("models.hv3.cabinet.cabinet.Get", {
      limit: 1000,
      select: ["id", "name", "status"],
    });

    // 转换为下拉选项格式
    const options = cabinetList.map((cabinet) => ({
      label: `${cabinet.name}`,
      value: cabinet.id,
    }));

    return Process("scripts.return.Success", options, "获取货柜数据成功");
  } catch (e) {
    log.Error("%v", "获取货柜数据异常:" + e.message);
    return Process("scripts.return.Error", null, 500, {
      options: [],
      message: "获取货柜数据失败",
    });
  }
}

// 获取主柜信息
function getMainCabinetInfo() {
  try {
    const cabinet = Process("models.hv3.cabinet.cabinet.Get", {
      select: ["ipAddress", "macAddress"],
      wheres: [
        {
          column: "type",
          value: "main",
        },
      ],
    })[0];

    if (!cabinet) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "未找到主柜信息,请先设置主柜"
      );
    }
    return Process("scripts.return.Success", cabinet, "获取主柜信息成功");
  } catch (e) {
    log.Error("%v", "获取主柜信息异常:" + e);
    return Process("scripts.return.Error", null, 500, "获取主柜信息失败");
  }
}

// 获取所有副柜信息
function getAllSecondaryCabinetInfo() {
  try {
    const cabinets = Process("models.hv3.cabinet.cabinet.Get", {
      wheres: [
        {
          column: "type",
          value: "secondary",
        },
      ],
    });
    return Process("scripts.return.Success", cabinets, "获取副柜信息成功");
  } catch (e) {
    log.Error("%v", "获取副柜信息异常:" + e);
    return Process("scripts.return.Error", null, 500, "获取副柜信息失败");
  }
}
