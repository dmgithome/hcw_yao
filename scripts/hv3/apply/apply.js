//创建申领单
function createApplyOrder(params) {
  try {
    console.log("params", params);
    if (!params?.suppliesList) {
      log.Error("科室申领，缺少必要参数，申领商品为null");
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }
    const result = Process("scripts.hv3.inventory.inventory.getStockQuantity");
    const stockMap = result.status === 200 ? result.data : {};
    let userNname = "系统自动申领";
    let userDepId=0;
    if (params.userID != 0) {
      const user = Process("models.admin.user.Find", params.userID, {
        select: ["name"],
      });

      if (!user) {
        log.Error("用户不存在");
        throw new Error("用户不存在");
      }
      userDepId = user.deptID||0;
      userNname = user.name;
    }
    //获取科室申领接口信息
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "科室申领");
    if (!status) {
      throw new Error("科室申领未配置或未启用");
    }

    //1、调用spd接口

    var cabgroup = Process("models.hv3.cabinet.smart_cabinet_bind.Get", {})[0];
    if (!cabgroup) {
      log.Error("科室申领，请先添加货柜组");
      return Process("scripts.return.Error", null, 400, "请先添加货柜组");
    }
    if (!cabgroup.rpId) {
      log.Error("科室申领，请先绑定仓库");
      return Process("scripts.return.Error", null, 400, "请先绑定仓库");
    }
    const sdCode = cabgroup.sdCode;
    const rpId = cabgroup.rpId;
    const repositoryName = cabgroup.rpName || "";
    const list = params.suppliesList.map((item) => {
      const consumable = Process("models.hv3.dictionary.all.Get", {
        select: ["spmId", "spsId", "hospId"],
        wheres: [{ column: "subCode", value: item.code }],
        limit: 1,
      })?.[0];
      if (!consumable) {
        log.Error(`科室申领，未找到子编码为 ${item.code} 的耗材`);
        throw new Error(`未找到子编码为 ${item.code} 的耗材`);
      }
      let spmId = consumable.spmId || "0";
      let spsId = consumable.spsId || "0";
      return {
        num: item.num, // 使用用户输入的num
        spmId: spmId+"",
        spsId: spsId+"",
        hospId: consumable.hospId || 0,
        comment: "",
        code: item.code,
      };
    });
    if (!list || list?.length == 0) {
      log.Error("科室申领，申领耗材列表为空");
      throw new Error(`申领耗材列表为空`);
    }
    const spdParams = {
      id:userDepId,
      applyType: 1, // 申领类型 1正常申领2应急申领
      comment: "",
      isSubmit: true, // 默认提交
      rpId: rpId, // 仓库ID
      suppliesList: list,
      sdCode: sdCode
    };
    let spdSccess = false;
    let spdResponseMsg = "";
    try {
      // 调用spd接口
      if (spdtype == 0) {
        spdParams.rpId = Number(rpId);
        //调用诺诺接口
        console.log("调用诺浦接口");
        spdParams.rpId = Number(rpId);
        const spdResponse = Process(
          "scripts.hv3.spd.spd.sentApplyOrderToSpd",
          spdParams
        );
        spdSccess = spdResponse.success;
        spdResponseMsg = spdResponse.message;
        if (spdSccess) {
          log.Info("spd申领成功");
          console.log("spd申领成功");
        } else {
          log.Error("spd申领失败", spdParams.message);
          console.log("spd申领失败");
        }
      } else {
        //调用第三方spd接口
        console.log("调用第三方spd接口");
       
        console.log("spdParams", spdParams);
        const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", spdParams, url);
        spdSccess = response.code == 200;
        spdResponseMsg = response.message;
      }
    } catch (e) {
      spdSccess = false;
      spdResponseMsg = e.message;
      log.Error("spd申领失败", e.message);
    }

    //2、保存主表和明细表

    const applyOrder = {
      // 移除 id 字段
      applyNo: `APP${Date.now()}`,
      userID: params.userID,
      userName: userNname,
      number: params.number,
      result: spdSccess ? "true" : "false",
      type: params.type,
      resultComment: spdResponseMsg,
      remark: "",
      rpId: rpId,
      repositoryName: repositoryName,
      created_at:params.timestamp|| Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
    };

    // 插入主表并获取自增ID
    const orderId = Process("models.hv3.log.apply_order.Create", applyOrder);

    params.suppliesList.forEach((item) => {
      const consumable = Process("models.hv3.dictionary.all.Get", {
        select: [
          "subCode",
          "name",
          "specifiacation",
          "manufacturer",
          "brand",
          "unit",
          "hospId",
        ],
        wheres: [{ column: "subCode", value: item.code }],
      })?.[0];

      if (!consumable) {
        throw new Error(`未找到子编码为 ${item.code} 的耗材`);
      }
      const stockQuantity = stockMap[consumable.subCode] || 0; // 获取库存数量，默认为0

      const detail = {
        // 删除UUID生成行
        applyOrderID: orderId,
        code: consumable.subCode,
        name: consumable.name,
        spec: consumable.specifiacation,
        manufacturer: consumable.manufacturer,
        brand: consumable.brand,
        unit: consumable.unit,
        stockQuantity: stockQuantity,
        applyNumber: item.num,
        state: spdSccess ? "申领" : "",
        hospId: consumable.hospId || 0,
        created_at:params.timestamp|| Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
      };
      // 插入明细
      Process("models.hv3.log.apply_detail.Create", detail);
    });
    if (spdSccess) {
      log.Info("申领单创建成功");
      return Process("scripts.return.Success", null, "申领单创建成功");
    } else {
      log.Error("向spd提交失败，失败申领单已保存:" + spdResponseMsg);
      return Process(
        "scripts.return.Error",
        null,
        500,
        "向spd提交失败，失败申领单已保存"
      );
    }
  } catch (e) {
    log.Error("申领单创建失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
//设置自动申领规则
function setAutoRule(params) {
  try {
    // 参数校验增强（新增lastModified相关校验）
    if (
      !params ||
      (!params.triggerType &&
        !params.isTriggerAtLowStock &&
        !params.isTriggerByFixtime) ||
      !params.lastModifiedBy ||
      !params.lastModifiedName
    ) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    // 构建更新数据（使用入参）
    const updateData = {
      triggerType: params.triggerType,
      isTriggerAtLowStock: params.isTriggerAtLowStock,
      lowStockTime: params.lowStockTime,
      isTriggerByFixtime: params.isTriggerByFixtime,
      fixtime: params.fixtime,
      fixedWeek: params.fixedWeek ? JSON.stringify(params.fixedWeek) : null,
      lastModifiedBy: params.lastModifiedBy, // 使用入参
      lastModifiedName: params.lastModifiedName, // 使用入参
    };

    // 检查是否已存在配置（增加更严谨的查询）
    const existing = Process("models.hv3.setting.auto_apply.Get", {
      select: ["id"],
      limit: 1,
      order: [{ column: "id", option: "desc" }], // 添加排序确保获取最新记录
    })?.[0]; // 添加数组解构

    if (existing?.id) {
      // 增加存在性校验
      const result = Process(
        "models.hv3.setting.auto_apply.Update",
        existing.id,
        updateData
      );
      if (result === 0) {
        // 添加更新结果校验
        throw new Error("自动申领规则更新失败，请检查参数有效性");
      }
    } else {
      Process("models.hv3.setting.auto_apply.Create", updateData);
    }

    return Process(
      "scripts.return.Success",
      "自动申领规则设置成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("自动申领规则设置失败: %v", e.message);
    return Process(
      "scripts.return.Error",
      null,
      500,
      `服务器内部错误: ${e.message}`
    );
  }
}
//获取自动申领规则
function getAutoRule() {
  try {
    // 查询自动申领配置（获取第一条记录）
    const rule = Process("models.hv3.setting.auto_apply.Get", {
      select: [
        "id",
        "triggerType",
        "isTriggerAtLowStock",
        "lowStockTime",
        "isTriggerByFixtime",
        "fixtime",
        "fixedWeek",
        "lastModifiedBy",
        "lastModifiedName",
      ],
      limit: 1,
      order: [{ column: "id", option: "desc" }],
    })?.[0];

    // 处理JSON字段
    if (rule?.fixedWeek) {
      rule.fixedWeek = JSON.parse(rule.fixedWeek);
    }

    const data = rule
      ? {
        id: rule.id,
        triggerType: rule.triggerType,
        isTriggerAtLowStock: rule.isTriggerAtLowStock,
        lowStockTime: rule.lowStockTime,
        isTriggerByFixtime: rule.isTriggerByFixtime,
        fixtime: rule.fixtime,
        fixedWeek: rule.fixedWeek || [],
        lastModifiedBy: rule.lastModifiedBy,
        lastModifiedName: rule.lastModifiedName,
      }
      : null;

    return Process("scripts.return.Success", data, "自动申领规则获取成功");
  } catch (e) {
    log.Error("自动申领规则获取失败: %v", e);
    return {
      status: 500,
      message: "服务器内部错误",
      data: null,
    };
  }
}
//分页查询申领单
function getApplicationOrder(params) {
  try {
    // 参数处理
    const page = Math.max(parseInt(params.page) || 1, 1);
    const pagesize = Math.min(
      Math.max(parseInt(params.pagesize) || 10, 1),
      100
    );

    // 构建查询条件（按Yao框架要求的参数结构）
    const conditions = {
      select: [
        "id",
        "applyNo",
        "userID",
        "userName",
        "number",
        "result",
        "type",
        "resultComment",
        "created_at",
      ],
      wheres: [],
      orders: [{ column: "id", option: "desc" }],
    };

    // 动态过滤条件（保持原有逻辑）
    if (params.userID)
      conditions.wheres.push({ column: "userID", value: params.userID });
    if (params.result)
      conditions.wheres.push({ column: "result", value: params.result });
    if (params.orderNo)
      conditions.wheres.push({
        column: "applyNo",
        op: "like",
        value: `%${params.orderNo}%`,
      });
    if (params.type)
      conditions.wheres.push({ column: "type", value: params.type });

    // 日期过滤调整（使用单个条件）
    if (Array.isArray(params.date) && params.date.length === 2) {
      conditions.wheres.push({
        column: "created_at",
        op: "gt",
        value: params.date[0] + ` 00:00:00`,
      });
      conditions.wheres.push({
        column: "created_at",
        op: "lt",
        value: params.date[1] + ` 23:59:59`,
      });
    }

    // 正确传递三个参数：查询条件、页码、页大小
    const result = Process(
      "models.hv3.log.apply_order.Paginate",
      conditions, // 查询条件
      page, // 当前页码
      pagesize, // 每页数量
      [{ column: "created_at", option: "desc" }] // 排序规则
    );

    // 关联明细数据
    const orders = result.data.map((order) => {
      const details = Process("models.hv3.log.apply_detail.Get", {
        wheres: [{ column: "applyOrderID", value: order.id }],
        select: ["code", "name", "applyNumber"],
      });
      return {
        ...order,
        created_at: order.created_at,
        details: details,
      };
    });

    return Process(
      "scripts.return.Success",
      {
        page: page,
        pagesize: pagesize,
        total: result.total,
        items: orders.map((order) => ({
          id: order.id,
          applyNo: order.applyNo,
          userName: order.userName,
          userID: order.userID,
          number: order.number,
          result: order.result === "true", // 转换为布尔值
          type: order.type,
          resultComment: order.resultComment,
          remark: order.remark || "", // 空值处理
          created_at: order.created_at,
        })),
      },
      "申领单获取成功"
    );
  } catch (e) {
    log.Error("分页查询失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
//根据id获取申领单详情
function getApplicationOrderDetailByID(id) {
  try {
    if (!id) {
      return { status: 400, message: "参数错误", data: null };
    }

    // 查询明细数据并格式化
    const details = Process("models.hv3.log.apply_detail.Get", {
      wheres: [{ column: "applyOrderID", value: id }],
      select: [
        "id",
        "code",
        "name",
        "spec",
        "manufacturer",
        "brand",
        "unit",
        "applyNumber",
        "stockQuantity",
      ],
    }).map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      spec: item.spec,
      manufacturer: item.manufacturer,
      brand: item.brand,
      unit: item.unit,
      stockQuantity: Number(item.stockQuantity),
      applyNumber: Number(item.applyNumber),
    }));

    return Process("scripts.return.Success", details, "请求成功");
  } catch (e) {
    console.log(`查询失败: ${e.message}`);
    return { status: 500, message: "服务器内部错误", data: null };
  }
}

function getInventoryConsumables() {
  try {
    const consumables = Process("models.hv3.setting.stock.Get", {
      select: [
        "code",
        "name",
        "spec",
        "brand",
        "manufacturer",
        "unit",
        "safeStockQuantity",
        "reorderPointQuantity",
        "quantityReplenishment",
      ],
      wheres: [{ column: "participateInApplication", value: true }],
    });
    if (consumables.length == 0) {
      return Process("scripts.return.Success", [], "当前无缺货耗材");
    }
    const stock = Process("scripts.hv3.inventory.inventory.getStockQuantity");
    if (stock.status != 200) {
      throw new Error(stock.message);
    }
    const stockMap = stock.data;

    const data = consumables.map((item) => ({
      name: item.name || "",
      code: item.code || "",
      spec: item.spec || "",
      unit: item.unit || "",
      stockNumber: stockMap[item.code] || 0,
      applyNumber: item.quantityReplenishment || 0,
    }));
    return Process("scripts.return.Success", data, "获取缺货未申领耗材成功");
  } catch (e) {
    log.Error("获取缺货耗材失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}

function setReplenish(params) {
  try {
    console.log("params", params);
    if (!params || !params.list) {
      return Process("scripts.return.success", "", "参数为空，退出操作");
    }

    const codeSet = new Set(params.list);

    console.log("codeSet", codeSet);
    if (!codeSet || codeSet.length == 0) {
      return Process("scripts.return.success", "", "参数为空，退出操作");
    }
    const applyDetailList = Process("models.hv3.log.apply_detail.Get", {
      wheres: [{ column: "state", value: "申领" }],
    });
    console.log("applyDetailList", applyDetailList);
    if (applyDetailList.length == 0) {
      return Process("scripts.return.Success", null, "当前无申领耗材");
    }
    let count = 0;
    applyDetailList.forEach((item) => {
      if (codeSet.has(item.code)) {
        Process("models.hv3.log.apply_detail.save", {
          id: item.id,
          state: "补货",
        });
        count++;
        log.Info(`申领耗材${item.code}补货成功`);
      }
    });
    console.log(`申领补货完毕，共补货成功 ${count}个`);
    log.Info(`申领补货完毕，共补货成功 ${count}个`);
    return Process("scripts.return.Success", null, "设置成功");
  } catch (e) {
    log.Error("获取缺货耗材失败: %v", e);
    return Process("scripts.return.Success", null, e.message);
  }
}

function test() {
  let res = setReplenish({ list: ["123", "00002-0001"] });
  console.log("res", res);
}
