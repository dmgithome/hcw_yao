// 待上架单据移除记录相关操作

/**
 * 移除待上架单据/明细
 * @param {Object} params - 请求参数
 * @param {string} params.exclusionType - 移除维度：order-整单, code-按耗材子码, rfid-按唯一码
 * @param {string} params.orderNo - 订单号（必填）
 * @param {string[]} params.codeList - 耗材子码列表（按code移除时）
 * @param {string[]} params.rfidList - 唯一码列表（按rfid移除时）
 * @param {string} params.reason - 移除原因
 * @param {number} params.userID - 操作人ID
 */
function excludeWarehousingOrder(params) {
  try {
    // 参数验证
    if (!params) {
      return Process("scripts.return.Error", null, 400, "参数不能为空");
    }

    const { exclusionType, orderNo, codeList, rfidList, reason, userID } = params;

    if (!exclusionType) {
      return Process("scripts.return.Error", null, 400, "移除维度不能为空");
    }

    if (!orderNo) {
      return Process("scripts.return.Error", null, 400, "订单号不能为空");
    }

    if (!userID) {
      return Process("scripts.return.Error", null, 400, "操作人ID不能为空");
    }

    // 根据移除维度创建记录
    let createdCount = 0;
    let errorItems = [];

    if (exclusionType === "order") {
      // 整单移除：创建一条记录，code和rfid为空
      try {
        // 检查是否已存在未恢复的整单移除记录
        const existing = Process("models.hv3.stock.warehousing_exclusion.Get", {
          wheres: [
            { column: "orderNo", value: orderNo },
            { column: "exclusionType", value: "order" },
            { column: "isRestored", value: false }
          ],
          limit: 1
        });

        if (existing && existing.length > 0) {
          return Process("scripts.return.Error", null, 400, "该订单已被移除，无需重复操作");
        }

        Process("models.hv3.stock.warehousing_exclusion.Create", {
          orderNo: orderNo,
          code: null,
          rfid: null,
          exclusionType: "order",
          reason: reason || null,
          operatorId: userID,
          isRestored: false
        });
        createdCount = 1;
      } catch (e) {
        return Process("scripts.return.Error", null, 500, `创建移除记录失败: ${e.message}`);
      }
    } else if (exclusionType === "code") {
      // 按耗材子码移除
      if (!codeList || !Array.isArray(codeList) || codeList.length === 0) {
        return Process("scripts.return.Error", null, 400, "按耗材子码移除时，codeList不能为空");
      }

      for (const code of codeList) {
        try {
          // 检查是否已存在未恢复的记录
          const existing = Process("models.hv3.stock.warehousing_exclusion.Get", {
            wheres: [
              { column: "orderNo", value: orderNo },
              { column: "code", value: code },
              { column: "exclusionType", value: "code" },
              { column: "isRestored", value: false }
            ],
            limit: 1
          });

          if (existing && existing.length > 0) {
            errorItems.push({ code, reason: "已被移除" });
            continue;
          }

          Process("models.hv3.stock.warehousing_exclusion.Create", {
            orderNo: orderNo,
            code: code,
            rfid: null,
            exclusionType: "code",
            reason: reason || null,
            operatorId: userID,
            isRestored: false
          });
          createdCount++;
        } catch (e) {
          errorItems.push({ code, reason: e.message });
        }
      }
    } else if (exclusionType === "rfid") {
      // 按唯一码移除
      if (!rfidList || !Array.isArray(rfidList) || rfidList.length === 0) {
        return Process("scripts.return.Error", null, 400, "按唯一码移除时，rfidList不能为空");
      }

      for (const rfid of rfidList) {
        try {
          // 检查是否已存在未恢复的记录
          const existing = Process("models.hv3.stock.warehousing_exclusion.Get", {
            wheres: [
              { column: "orderNo", value: orderNo },
              { column: "rfid", value: rfid },
              { column: "exclusionType", value: "rfid" },
              { column: "isRestored", value: false }
            ],
            limit: 1
          });

          if (existing && existing.length > 0) {
            errorItems.push({ rfid, reason: "已被移除" });
            continue;
          }

          Process("models.hv3.stock.warehousing_exclusion.Create", {
            orderNo: orderNo,
            code: null,
            rfid: rfid,
            exclusionType: "rfid",
            reason: reason || null,
            operatorId: userID,
            isRestored: false
          });
          createdCount++;
        } catch (e) {
          errorItems.push({ rfid, reason: e.message });
        }
      }
    } else {
      return Process("scripts.return.Error", null, 400, "无效的移除维度");
    }

    const resultData = {
      createdCount,
      errorCount: errorItems.length,
      errorItems: errorItems.length > 0 ? errorItems : undefined
    };

    return Process(
      "scripts.return.Success",
      resultData,
      `移除成功：${createdCount}条${errorItems.length > 0 ? `，失败：${errorItems.length}条` : ""}`
    );
  } catch (e) {
    log.Error("%v", "移除待上架单据失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 恢复已移除的记录
 * @param {Object} params - 请求参数
 * @param {number[]} params.idList - 移除记录ID列表
 * @param {number} params.userID - 操作人ID
 */
function restoreWarehousingOrder(params) {
  try {
    if (!params) {
      return Process("scripts.return.Error", null, 400, "参数不能为空");
    }

    const { idList, userID } = params;

    if (!idList || !Array.isArray(idList) || idList.length === 0) {
      return Process("scripts.return.Error", null, 400, "idList不能为空");
    }

    if (!userID) {
      return Process("scripts.return.Error", null, 400, "操作人ID不能为空");
    }

    let restoredCount = 0;
    let errorItems = [];
    const currentTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

    for (const id of idList) {
      try {
        // 查询记录是否存在
        const record = Process("models.hv3.stock.warehousing_exclusion.Find", id, {});
        if (!record) {
          errorItems.push({ id, reason: "记录不存在" });
          continue;
        }

        if (record.isRestored) {
          errorItems.push({ id, reason: "记录已恢复" });
          continue;
        }

        // 更新记录
        Process("models.hv3.stock.warehousing_exclusion.Update", id, {
          isRestored: true,
          restoredAt: currentTime,
          restoredBy: userID
        });
        restoredCount++;
      } catch (e) {
        errorItems.push({ id, reason: e.message });
      }
    }

    const resultData = {
      restoredCount,
      errorCount: errorItems.length,
      errorItems: errorItems.length > 0 ? errorItems : undefined
    };

    return Process(
      "scripts.return.Success",
      resultData,
      `恢复成功：${restoredCount}条${errorItems.length > 0 ? `，失败：${errorItems.length}条` : ""}`
    );
  } catch (e) {
    log.Error("%v", "恢复移除记录失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 查询移除记录列表（分页）
 * @param {Object} params - 请求参数
 * @param {string} params.orderNo - 订单号（模糊搜索）
 * @param {string} params.code - 耗材子码
 * @param {string} params.rfid - 唯一码
 * @param {string} params.exclusionType - 移除维度
 * @param {boolean} params.isRestored - 是否已恢复
 * @param {string[]} params.date - 时间范围 [startDate, endDate]
 * @param {number} params.page - 当前页码
 * @param {number} params.pagesize - 分页大小
 */
function getExclusionRecords(params) {
  try {
    const {
      orderNo,
      code,
      rfid,
      exclusionType,
      isRestored,
      date,
      page = 1,
      pagesize = 10
    } = params || {};

    // 构建查询条件
    const wheres = [];

    if (orderNo) {
      wheres.push({ column: "orderNo", op: "like", value: `%${orderNo}%` });
    }

    if (code) {
      wheres.push({ column: "code", value: code });
    }

    if (rfid) {
      wheres.push({ column: "rfid", value: rfid });
    }

    if (exclusionType) {
      wheres.push({ column: "exclusionType", value: exclusionType });
    }

    if (isRestored !== undefined && isRestored !== null) {
      wheres.push({ column: "isRestored", value: isRestored });
    }

    if (date && Array.isArray(date) && date.length === 2) {
      wheres.push({ column: "created_at", op: ">=", value: date[0] + " 00:00:00" });
      wheres.push({ column: "created_at", op: "<=", value: date[1] + " 23:59:59" });
    }

    // 查询总数
    const total = Process("models.hv3.stock.warehousing_exclusion.Get", {
      wheres,
      limit: 100000
    }).length;

    // 查询列表
    const records = Process("models.hv3.stock.warehousing_exclusion.Get", {
      wheres,
      withs: { operator: {}, restoredByUser: {} },
      orders: [{ column: "created_at", option: "desc" }],
      limit: pagesize,
      page: page
    });

    // 格式化返回数据
    const items = (records || []).map((item, index) => ({
      id: item.id,
      orderNo: item.orderNo,
      code: item.code,
      rfid: item.rfid,
      exclusionType: item.exclusionType,
      reason: item.reason,
      operatorId: item.operatorId,
      operatorName: item.operator?.name || "",
      isRestored: item.isRestored,
      restoredAt: item.restoredAt,
      restoredBy: item.restoredBy,
      restoredByName: item.restoredByUser?.name || "",
      createdAt: item.created_at,
      updatedAt: item.updated_at,
      index: (page - 1) * pagesize + index + 1
    }));

    return Process("scripts.return.Success", {
      items,
      page,
      pagesize,
      total
    }, "查询成功");
  } catch (e) {
    log.Error("%v", "查询移除记录失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/**
 * 获取所有未恢复的移除记录（供过滤使用）
 * @returns {Object} 返回移除记录的集合，用于快速查找（使用普通对象，兼容Process序列化）
 */
function getActiveExclusions() {
  try {
    const exclusions = Process("models.hv3.stock.warehousing_exclusion.Get", {
      wheres: [{ column: "isRestored", value: false }],
      limit: 100000
    });

    // 使用普通对象代替 Set/Map，确保跨 Process 调用时能正确序列化
    const excludedOrders = {}; // 整单移除的订单号：{ orderNo: true }
    const excludedCodes = {};  // 按子码移除：{ orderNo: { code: true } }
    const excludedRfids = {};  // 按唯一码移除：{ orderNo: { rfid: true } }

    (exclusions || []).forEach(item => {
      if (item.exclusionType === "order") {
        excludedOrders[item.orderNo] = true;
      } else if (item.exclusionType === "code" && item.code) {
        if (!excludedCodes[item.orderNo]) {
          excludedCodes[item.orderNo] = {};
        }
        excludedCodes[item.orderNo][item.code] = true;
      } else if (item.exclusionType === "rfid" && item.rfid) {
        if (!excludedRfids[item.orderNo]) {
          excludedRfids[item.orderNo] = {};
        }
        excludedRfids[item.orderNo][item.rfid] = true;
      }
    });

    return {
      excludedOrders,
      excludedCodes,
      excludedRfids
    };
  } catch (e) {
    log.Error("%v", "获取移除记录失败:" + e.message);
    return {
      excludedOrders: {},
      excludedCodes: {},
      excludedRfids: {}
    };
  }
}

/**
 * 检查单个耗材是否被移除
 * @param {string} orderNo - 订单号
 * @param {string} code - 耗材子码
 * @param {string} rfid - 唯一码
 * @param {Object} exclusions - 移除记录集合
 * @returns {boolean} 是否被移除
 */
function isExcluded(orderNo, code, rfid, exclusions) {
  // 整单移除
  if (exclusions.excludedOrders[orderNo]) {
    return true;
  }

  // 按子码移除
  if (exclusions.excludedCodes[orderNo] && exclusions.excludedCodes[orderNo][code]) {
    return true;
  }

  // 按唯一码移除
  if (exclusions.excludedRfids[orderNo] && exclusions.excludedRfids[orderNo][rfid]) {
    return true;
  }

  return false;
}
