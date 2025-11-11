// 校正耗材库存信息
/**
 * 处理库存校正
 * @param {Object} params - 校正参数
 * @returns {Object} 返回操作结果
 */
function handleInventoryCorrection(params) {
  try {
    const { rfid, userID, type, cabinetID, remark, inventoryTime, errorType } =
      params;
    const created_at = params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

    // console.log("校正参数：", params);
    // 参数校验
    if (
      !type ||
      !rfid ||
      !userID ||
      !cabinetID ||
      !inventoryTime ||
      !errorType
    ) {
      throw new Error("缺少必要参数");
    }
    console.log("type", type);
    //处理完，需要把此次修改添加到到日志表InventoryAbnormalRecord中，方便后续查询
    if (type === "putback") {
      //1、放回：在库存表中存在，但状态不是在库的耗材，现盘存中到此耗材，所以把库存表中的记录修改状态为在库（inStock）,
      //并把TakeAndReturnLogDetail表中的查找该耗材最后一次的记录，如果是take状态，就删除该记录，是return状态，就不做处理。
      putback(rfid);
    } else if (type === "delete") {
      //2、删除：在库存表中存在，盘存中不存在，现实中已找不到此耗材，所以清空库中出现过的表中的记录删除
      deleteInventory(rfid);
    } else if (type === "modify") {
      //3、修改：在库存表中不存在，盘存中存在，现实中已找到此耗材，所以把盘存中的记录插入库存表中，
      //并且修改状态为在库（inStock），相应的按逻辑修改添加入库退库表和取还表中的记录
      modifyInventory(rfid, cabinetID);
    }
    else if (type === "disappear") {
      //4、消失：在库存表中不存在，但在盘存中盘到，处理方式直接拿走
    } else if (type === "errortake") {
      //5、异常取用：需要在取用记录表补上对应耗材的取用记录，在异常处理记录的表、取用记录明细表和详情表等其他相关表也要同步更新
      let res = handleTakeAbnormal(params);
      if (res.status != 200) {
        throw new Error(res.msg);
      }
    }
    else {
      throw new Error("校正类型错误");
    }
    //添加到日志表InventoryAbnormalRecord中
    const updateData = {
      RFID: rfid,
      type: type,
      userID: userID,
      cabinetID: cabinetID,
      remark: remark,
      inventoryTime: inventoryTime,
      errorType: errorType,
      handleMethod: type,
      created_at: created_at,
    };
    Process("models.hv3.log.InventoryAbnormalRecord.create", updateData);

    log.Info("%v", `校正成功并已添加库存异常记录表中`);

    // 向spd 发送消息
    const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
    console.log("sdCode", sdCode);
    if (!sdCode) {
      log.Error("未查询到智能柜绑定信息,向spd提交取用归还信息终止");
    } else {
      let spdParams = {};
      // 根据userID 获取用户信息
      const userInfo = Process("models.admin.user.Find", userID, {
        withs: {
          dept: {
            query: {
              select: ["id", "name"]
            }
          }
        }
      });

      let deptName = Process("models.hv3.cabinet.cabinet.Get", {
        wheres: [{
          column: "id",
          value: cabinetID,
          operator: "=",
        }]
      })[0]?.name || "";

      spdParams = {
        userName: userInfo.name,
        sdCode: sdCode,
        deptName: userInfo.dept.name,
        operationDate: created_at,
        data: [
          {
            rfid: rfid,
            cabinetName: deptName,
            operationType: "inventory",
            exceptionDescription: "inventoryShortage",
            correctiveAction:returnType(type)
          }
        ]

      }

      console.log("向spd提交取用归还信息", JSON.stringify(spdParams));
      const spdResult = Process("scripts.hv3.spd.dataToSpd.correctInventoryToSpd", spdParams);

      log.Info("%v", " 向spd提交取用归还信息 提交结果》》》" + JSON.stringify(spdResult));

    }


    return Process(
      "scripts.return.Success",
      null,
      "校正成功并已添加库存异常记录表中"
    );
  } catch (e) {
    console.log("校正失败：", e.message);
    log.Error("%v", `校正失败：${e.message}`);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
function putback(rfid) {
  console.log("校正：放回");
  log.Info("%v", `校正方式：放回`);
  const query = new Query("default");
  //use statement
  let res = query.Get({
    sql: {
      stmt: "SELECT Count(id) as count FROM inventory WHERE rfid = ?",
      args: [rfid],
    },
  });
  if (res[0].count == 0) {
    console.log("该耗材在库存表中不存在");
    log.Error("%v", `无法操作，该耗材在库存表中不存在`);
    throw new Error("无法操作，该耗材在库存表中不存在");
  }

  res = query.Get({
    sql: {
      stmt: "update inventory set status=? WHERE rfid =?",
      args: ["inStock", rfid],
    },
  });
  console.log("inventory修改inStock成功");
  log.Info("%v", `inventory修改inStock成功`);
  res = query.First({
    sql: {
      stmt: "SELECT * FROM TakeAndReturnLogDetail WHERE rfid = ? order by id desc",
      args: [rfid],
    },
  });
  if (res && res.type == "take") {
    query.Get({
      sql: {
        stmt: "delete FROM TakeAndReturnLogDetail WHERE id =?",
        args: [res.id],
      },
    });
    log.Info("%v", `TakeAndReturnLogDetail删除成功`);
    console.log("TakeAndReturnLogDetail删除成功");
  } else {
    console.log("该耗材没有取还记录");
    log.Info("%v", `该耗材没有取还记录`);
  }
  return true;
}
function deleteInventory(rfid) {
  log.Info("%v", `校正方式：删除`);
  const query = new Query("default");

  query.Get({
    sql: {
      stmt: "delete FROM inventory WHERE rfid = ?",
      args: [rfid],
    },
  });
  query.Get({
    sql: {
      stmt: "delete FROM inboundAndReturnDetail WHERE rfid = ?",
      args: [rfid],
    },
  });
  query.Get({
    sql: {
      stmt: "delete FROM TakeAndReturnLogDetail WHERE rfid = ?",
      args: [rfid],
    },
  });
  log.Info("%v", `已清空该耗材在库表、入库表、取还表中的记录`);
}
function modifyInventory(rfid, cabinetID) {
  log.Info("%v", `校正方式：修改`);
  const query = new Query("default");
  //库存表中查找
  let InventoryObj = query.First({
    sql: {
      stmt: "SELECT id,status FROM inventory WHERE rfid = ?",
      args: [rfid],
    },
  });

  if (InventoryObj) {
    if (InventoryObj.status == "inStock") {
      log.Error("%v", `无法操作，该耗材已经是在库状态`);
      throw new Error("无法操作，该耗材已经是在库状态");
    }
  }
  //1、先从上架表中查找此耗材，若存在说明之前上架过，直接使用
  //2、若不存在，抛出异常，提醒按正规流程上架
  const inboundGoods = query.First({
    sql: {
      stmt: "SELECT * FROM inboundAndReturnDetail where rfid=? order by id desc",
      args: [rfid],
    },
  });
  if (!inboundGoods) {
    console.log("该耗材从未上架过");
    log.Error("%v", `无法操作，经检查该耗材从未上架过，请按正规流程进行上架`);
    throw new Error("无法操作，经检查该耗材从未上架过，请按正规流程进行上架");
  }
  //3、若存在，修改TakeAndReturnLogDetail表中的记录，
  //如存在并且是take状态，就修改为return状态，否则不做处理，认为是上架即可。

  let res = query.First({
    sql: {
      stmt: "SELECT * FROM TakeAndReturnLogDetail where rfid=? order by id desc",
      args: [rfid],
    },
  });
  if (res && res.type == "take") {
    const logId = res.operationRecordId;

    query.Get({
      sql: {
        stmt: "update TakeAndReturnLog set takedNum=takedNum-1 WHERE id =?",
        args: [logId],
      },
    });
    query.Get({
      sql: {
        stmt: "delete from TakeAndReturnLogDetail WHERE id =?",
        args: [res.id],
      },
    });
    log.Info("%v", `取用明细表中TakeAndReturnLogDetail删除成功`);
  } else {
    log.Info("%v", `该耗材没有取还记录,无需修改`);
  }
  //4、插入库存表中，
  //并把状态修改为在库（inStock）

  if (InventoryObj) {
    //当前在库表中是出库状态，修改为在库状态
    query.Get({
      sql: {
        stmt: "update inventory set status=? WHERE id = ?",
        args: ["inStock", InventoryObj.id],
      },
    });
    log.Info(`修改库存表中耗材${rfid}的状态为在库`);
    console.log(`修改库存表中耗材${rfid}的状态为在库`);
  } else {
    dictionaryID = query.First({
      sql: {
        stmt: "SELECT id FROM AllConsumablesDictionary where subCode=? order by id desc",
        args: [inboundGoods.code],
      },
    });
    if (inboundGoods.expiryDate && inboundGoods.code) {
      // 计算过期日期
      let { expiryStatus, nearExpiryDays } = calExpiryDay(
        inboundGoods.code,
        inboundGoods.expiryDate
      );
      inboundGoods.expiryStatus = expiryStatus;
      inboundGoods.nearExpiryDays = nearExpiryDays;
    } else {
      inboundGoods.nearExpiryDays = 3000;
      inboundGoods.expiryStatus = "normal";
    }

    let inventory = {
      ...inboundGoods,
      dictionaryID: dictionaryID || 0,
      cabinetID: cabinetID,
      status: "inStock",
    };
    console.log("插入库存表中", inventory);
    Process("models.hv3.stock.inventory.create", inventory);
    log.Info(`耗材${rfid}已插入库存表中`);
    console.log("已插入库存表中");
  }
  return true;
}
// 计算过期日期
/**
 * 计算过期日期
 * @param {string} code - 耗材编码
 * @returns {Object} 返回过期状态和剩余天数
 */
function calExpiryDay(code, expiryDateStr) {
  const expireWarnings = Process("models.hv3.setting.expire.Get", {
    wheres: [
      {
        column: "code",
        value: code,
      },
    ],
    limit: 1,
  })[0];
  // 获取业务设置默认值
  const businessSetting = Process("models.hv3.setting.business.Get", {
    limit: 1,
  })[0];
  let warningDays = businessSetting?.expiryWarningDefaultValue || 30;

  //效期预警配置
  if (expireWarnings?.expiryWarningTime) {
    warningDays = parseInt(expireConfig.expiryWarningTime);
  }
  console.log("warningDays", warningDays);
  const now = new Date();
  // 计算剩余天数当前时间
  const expiryDate = new Date(expiryDateStr);
  const daysRemaining = Math.ceil((expiryDate - now) / (1000 * 3600 * 24));

  // 确定效期状态
  let status = "normal";
  if (daysRemaining < 0) {
    status = "expired";
  } else if (daysRemaining <= warningDays) {
    status = "nearExpiry";
  }
  return {
    expiryStatus: status,
    nearExpiryDays: daysRemaining,
  };
}

// 异常取用
function handleTakeAbnormal(params) {
  try {
    const { rfid, userID, cabinetID, remark, inventoryTime, errorType } = params;
    const created_at = params?.timestamp || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    // 参数校验
    if (!rfid || !userID || !cabinetID || !inventoryTime || !errorType) {
      throw new Error("缺少必要参数");
    }
    // 1.取用归还详情，取用归还记录表，库存表（出库），盘点异常记录校正表

    // 获取库存信息并修改库存表
    let inventory = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        {
          column: "rfid",
          value: rfid,
        },
      ],
    })[0]

    let _record = {
      operatorId: userID,
      isTake: true,
      isReturn: false,
      takedNum: 1,
      returnNum: 0,
      openDoorTime: created_at,
      closeDoorTime: created_at,
      cabinetID: cabinetID,
      created_at
    }
    let res = Process("models.hv3.log.take_and_return.create", _record);

    // 取用归还详情
    let _detail = {
      rfid: rfid,
      name: inventory?.name || "",
      code: inventory?.code || "",
      brand: inventory?.brand || "",
      spec: inventory?.spec || "",
      manufacturer: inventory?.manufacturer || "",
      unit: inventory?.unit || "",
      batch: inventory?.batch || "",
      operationRecordId: res ? res : 0,
      type: "take",
      number: 1,
      remark: remark,
      expiryDate: inventory?.expiryDate || "",
      expiryStatus: inventory?.expiryStatus || "",
      created_at: created_at,

    }
    Process("models.hv3.log.take_and_return_detail.create", _detail);

    // 库存表
  Process("models.hv3.stock.inventory.update", inventory.id, { status: "taken" });

    log.Info("%v", `异常取用成功`);
    return Process(
      "scripts.return.Success",
      null,
      "异常取用成功"
    );

  } catch (e) {
    console.log("异常取用失败：", e.message);
    log.Error("%v", `异常取用失败：${e.message}`);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

// 返回类型
function returnType(param) {
  // delete-删除耗材（缺量）；putback-返回耗材（缺量）;modify-修正记录(超量)；disappear拿走(超量)

  //  处理方式：returnConsumables -放回耗材(缺失) deleteInventory-修正库内记录即取走耗材（缺失） abnormalTake-异常取用(缺失) takeConsumables-取走耗材(超量) modifyInventory-修正库内记录(超量)
  switch (param) {
    case "delete":
      return "deleteInventory";
    case "putback":
      return "returnConsumables";
    case "modify":
      return "modifyInventory";
    case "disappear":
      return "takeConsumables";
    case "errortake":
      return "abnormalTake";
    default:
      return "未知类型";
  }
}
