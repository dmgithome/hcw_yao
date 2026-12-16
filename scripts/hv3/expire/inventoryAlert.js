function deleteStockWarningValueByID(ID) {
  try {
    const id = ID;
    if (!id) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 ID");
    }

    // 先查找对应的记录
    const record = Process("models.hv3.setting.stock.Find", id, {
      select: ["id"],
    });

    if (!record) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "未找到对应的耗材库存预警记录"
      );
    }

    // 调用模型方法删除记录
    Process("models.hv3.setting.stock.destroy", id);

    return Process(
      "scripts.return.Success",
      "删除耗材库存预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("删除耗材库存预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function addStockWarningConsumables(params) {
  try {
    let errorItems = []; //记录已经存在的耗材
    if (!params || !params.list || params.list.length === 0) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 list");
    }
    for(const item of params.list) {
      const missing=["name","code","spec","brand","manufacturer","unit","sellPkgSpec","sellPkgUnit"]
        .filter(k=>!String(item[k]||"").trim());
      if(!Number.isSafeInteger(Number(item.sellPkgUnitNum)) || Number(item.sellPkgUnitNum)<1) missing.push("sellPkgUnitNum");
      if(missing.length) return Process("scripts.return.Error",null,400,"库存预警缺少 "+missing.join(",")+"，请先补齐字典");
    }
    const incomplete=new Query("default").Get({sql:{
      stmt:"SELECT subCode FROM AllConsumablesDictionary WHERE deleted_at IS NULL AND subCode IN (SELECT value FROM json_each(?)) "+
        "AND (trim(coalesce(brand,''))='' OR trim(coalesce(sellPkgUnit,''))='' OR trim(coalesce(sellPkgSpec,''))='' OR coalesce(sellPkgUnitNum,0)<1) LIMIT 1",
      args:[JSON.stringify(params.list.map(r=>r.code))]}});
    if(incomplete.length) return Process("scripts.return.Error",null,409,"请先补齐字典品牌及销售包装信息");
    params.list.forEach((item) => {
      const {
        name,
        code,
        spec,
        brand,
        manufacturer,
        unit,
        sellPkgSpec,
        sellPkgUnit,
        sellPkgUnitNum,
      } = item;
      // 判断是否存在相同的耗材
      const existingConsumable = Process("models.hv3.setting.stock.Get", {
        wheres: [{ column: "code", value: code }],
      });
      if (existingConsumable.length > 0) {
        errorItems.push({
          name: item.name,
          reason: "耗材信息已存在",
        });
        return;
      } else {
        // 调用模型方法创建库存预警耗材记录
        Process("models.hv3.setting.stock.Create", {
          name,
          code,
          spec,
          brand,
          manufacturer,
          unit,
          sellPkgSpec,
          sellPkgUnit,
          sellPkgUnitNum,
        });
      }
    });

    if (errorItems.length > 0) {
      return Process(
        "scripts.return.Error",
        errorItems,
        404,
        `添加库存预警耗材部分失败: ${
          errorItems.length
        } 个条目失败:${JSON.stringify(...errorItems)}`
      );
    }
    return Process(
      "scripts.return.Success",
      "添加库存预警耗材成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("添加库存预警耗材失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function setWarningValue(params) {
  try {
    // 检查入参是否包含 list 字段
    if (
      !params ||
      !params.list ||
      !Array.isArray(params.list) ||
      params.list.length === 0
    ) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "缺少必要参数，入参需要包含非空的 list 数组"
      );
    }

    params.list.forEach((item) => {
      const { id } = item;
      if (!id) {
        return Process(
          "scripts.return.Error",
          null,
          400,
          "每个条目都需要包含 id"
        );
      }

      Process("models.hv3.setting.stock.Find", id, { select: ["id"] });
    });

    // 遍历 list 数组，设置每个耗材的库存预警值
    params.list.forEach((item) => {
      const {
        id,
        code,
        quantityReplenishment,
        safeStockQuantity,
        maxStockQuantity,
        reorderPointQuantity,
        participateInApplication,
      } = item;

      // 检查必要字段是否存在
      if (
        typeof id === "undefined" ||
        !code ||
        typeof quantityReplenishment === "undefined" ||
        typeof safeStockQuantity === "undefined" ||
        typeof maxStockQuantity === "undefined" ||
        typeof reorderPointQuantity === "undefined" ||
        typeof participateInApplication === "undefined"
      ) {
        return Process(
          "scripts.return.Error",
          null,
          400,
          "每个条目都需要包含 id、code、quantityReplenishment、safeStockQuantity、maxStockQuantity、reorderPointQuantity 和 participateInApplication 字段"
        );
      }

      // 值必须大于0
      if (
        quantityReplenishment <= 0 ||
        safeStockQuantity <= 0 ||
        maxStockQuantity <= 0 ||
        reorderPointQuantity <= 0
      ) {
        return Process(
          "scripts.return.Error",
          null,
          400,
          "设置失败，安全库存，定量补货数，最大库存数量和再订货点的值必须大于0"
        );
      }

      // 调用模型方法设置库存预警值
      Process("models.hv3.setting.stock.Update", id, {
        code,
        quantityReplenishment,
        safeStockQuantity,
        maxStockQuantity,
        reorderPointQuantity,
        participateInApplication,
      });
    });

    return Process(
      "scripts.return.Success",
      "设置耗材库存预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("设置耗材库存预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function batchDeleteStockWarningValueByID(params) {
  try {
    // 检查是否存在必要参数
    if (!params || !params.IDList || params.IDList.length === 0) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 IDList");
    }

    var ids = params.IDList.map((item) => item.id);
    Process("models.hv3.setting.stock.destroywhere", {
      wheres: [
        {
          column: "id",
          op: "in",
          value: ids,
        },
      ],
    });

    return Process(
      "scripts.return.Success",
      "批量删除耗材库存预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("批量删除耗材库存预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
// 获取库存预警设置列表
function getStockWarningSettingList(page, pagesize) {
  try {
    // 处理参数，若未传入则使用默认值
    const pageNum = parseInt(page) || 1;
    const pageSizeNum = parseInt(pagesize) || 10;

    // 构建查询参数
    const query = {
      select: [
        "id",
        "name",
        "code",
        "spec",
        "brand",
        "manufacturer",
        "unit",
        "sellPkgSpec",
        "sellPkgUnit",
        "sellPkgUnitNum",
        "quantityReplenishment",
        "safeStockQuantity",
        "maxStockQuantity",
        "reorderPointQuantity",
        "participateInApplication",
      ],
    };

    // 格式化返回结果
    // 调用模型方法进行分页查询
    const result = Process(
      "models.hv3.setting.stock.Paginate",
      query,
      pageNum,
      pageSizeNum
    );
    //获取库存预警信息列表
    let { suppliesList, hasAppWithoutReplList } = Process(
      "scripts.hv3.schedules.autoApply.getStockStatus"
    );

    suppliesList.forEach((item) => {
      item.status = "unapplied";
    });
    hasAppWithoutReplList.forEach((item) => {
      item.status = "applied";
    });
    console.log("suppliesList", suppliesList);
    console.log("hasAppWithoutReplList", hasAppWithoutReplList);
    const statusMap = new Map([
      ...suppliesList.map((item) => [
        item?.code || "",
        item?.status || "normal",
      ]),
      ...hasAppWithoutReplList.map((item) => [
        item?.code || "",
        item?.status || "normal",
      ]),
    ]);
    // 将Map转换为普通对象
    const statusObj = Object.fromEntries(statusMap);
    let items = result?.data;
    console.log("返回项：", items);
    if (items && items.length > 0) {
      items = items.map((item) => {
        return {
          ...item,
          status: statusObj[item?.code] || "normal", // 如果没有对应的状态，则默认为'normal'
        };
      });
    }
    // 格式化返回结果
    const formattedResult = {
      page: result.page,
      pagesize: result.pagesize,
      total: result.total,
      items: items,
    };

    return Process(
      "scripts.return.Success",
      formattedResult,
      "获取库存预警设置列表成功"
    );
  } catch (e) {
    log.Error("获取库存预警设置列表失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
