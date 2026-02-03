function addExpirationWarningConsumables(params) {
  try {
    if (!params || !params.list || params.list.length === 0) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 list");
    }

    params.list.forEach((item) => {
      const { name, code, spec, brand, manufacturer, unit, expiryWarningTime } =
        item;

      // 新增查重逻辑
      const existing = Process("models.hv3.setting.expire.Get", {
        select: ["id"],
        wheres: [{ column: "code", value: code }],
        limit: 1,
      });

      if (existing && existing.length > 0) {
        log.Info("跳过已存在的耗材编码: %s", code);
        return; // 跳过已存在的记录
      }

      // 创建效期预警记录
      Process("models.hv3.setting.expire.Create", {
        name,
        code,
        spec,
        brand,
        manufacturer,
        unit,
        expiryWarningTime,
      });
    });

    return Process(
      "scripts.return.Success",
      "添加效期预警耗材成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("添加效期预警耗材失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}
function deleteExpirationWarningValueByID(ID) {
  try {
    const id = ID;
    if (!id) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 ID");
    }

    // 先查找对应的记录
    const record = Process("models.hv3.setting.expire.Find", id, {
      select: ["id"],
    });

    if (!record) {
      return Process(
        "scripts.return.Error",
        null,
        404,
        "未找到对应的耗材效期预警记录"
      );
    }

    // 调用模型方法删除记录
    Process("models.hv3.setting.expire.destroy", id);

    return Process(
      "scripts.return.Success",
      "删除耗材效期预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("删除耗材效期预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function batchDeleteNearExpiryWarningValue(params) {
  try {
    if (!params || !params.IDList || params.IDList.length === 0) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数 IDList");
    }

    const ids = params.IDList.map((item) => item.id);
    var query = {
      wheres: [
        {
          column: "id",
          op: "in",
          value: ids,
        },
      ],
    };
    Process("models.hv3.setting.expire.destroywhere", query);

    return Process(
      "scripts.return.Success",
      "批量删除耗材效期预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("批量删除耗材效期预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}
function setExpirationWarningValue(params) {
  try {
    if (!params || params.length === 0) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    const { id, code, expiryWarningTime } = params;
    if (!id || !code || typeof expiryWarningTime === "undefined") {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "每个条目都需要包含 id、code 和 expiryWarningTime"
      );
    }

    // 调用模型方法更新记录
    Process("models.hv3.setting.expire.Update", id, {
      code,
      expiryWarningTime,
    });

    return Process(
      "scripts.return.Success",
      "设置耗材效期预警值成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("设置耗材效期预警值失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常: ${e.message}`);
  }
}
function getExpiryWarningSettingList(page, pagesize) {
  try {
    // 构建查询条件
    const query = {
      select: [
        "id",
        "name",
        "code",
        "spec",
        "brand",
        "manufacturer",
        "unit",
        "expiryWarningTime",
      ],
      wheres: [],
    };

    // 执行分页查询
    const result = Process(
      "models.hv3.setting.expire.Paginate",
      query,
      page,
      pagesize
    );

    // 格式化返回数据
    const formattedData = {
      page: result.page,
      pagesize: result.pagesize,
      total: result.total,
      items: result.data,
    };

    return Process(
      "scripts.return.Success",
      formattedData,
      "获取耗材效期预警值设置列表成功"
    );
  } catch (e) {
    log.Error("获取耗材效期预警值设置列表失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getExpiryWarningList(page, pagesize) {
  try {
    // 构建查询条件
    const query = {
      wheres: [
        {
          column: "expiryStatus",
          op: "ne",
          value: "normal",
        },
      ],
      withs: {
        cabinet: {
          query: {
            select: ["id", "name"],
          },
        },
      },
      orders: [{ column: "expiryStatus", option: "desc" }],
    };

    // 执行分页查询
    const result = Process(
      "models.hv3.stock.inventory.Paginate",
      query,
      page,
      pagesize
    );

    // 计算过期数量
    const expireNum = result.data.filter(
      (item) => item.expiryStatus === "nearExpiry"
    ).length;
    const expiredNum = result.data.filter(
      (item) => item.expiryStatus === "expired"
    ).length;

    // 格式化返回数据
    const data = {
      expireNum,
      expiredNum,
      page: result.page,
      pagesize: result.pagesize,
      total: result.total,
      items: result.data.map((item) => ({
        id: item.id,
        dictionaryID: item.dictionaryID || 0,
        rfid: item.rfid || "",
        batch: item.batch || "",
        expiryDate: item.expiryDate || "",
        productionDate: item.productionDate || "",
        code: item.code || "",
        name: item.name || "",
        spec: item.spec || "",
        price: item.price ? String(item.price) : "0",
        manufacturer: item.manufacturer || "",
        brand: item.brand || "",
        number: item.number || 0,
        expiryStatus: item.expiryStatus || "",
        nearExpiryDays: item.nearExpiryDays || 0,
        createdAt: item.createdAt || "",
        updatedAt: item.updatedAt || "",
        cabinet: item.cabinet
          ? {
              id: item.cabinet.id,
              name: item.cabinet.name,
            }
          : null,
      })),
    };
    return Process("scripts.return.Success", data, "获取耗材效期预警列表成功");
  } catch (e) {
    log.Error("获取耗材效期预警列表失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
