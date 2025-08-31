/**
 * 本地耗材字典相关方法
 * @author zlr
 */

// 向本地耗材字典中添加耗材
function addLocalStockDict(params) {
  try {
    let { idLists } = params;

    if (idLists.length == 0) {
      return Process("scripts.return.Error", null, "400", "参数错误");
    }

    let successCount = 0;
    let skipCount = 0;
    let errorCount = 0; // 错误计数/未找到耗材信息

    // 遍历所有传入的耗材ID
    idLists.forEach((item) => {
      // 检查本地字典是否存在
      const existing = Process("models.hv3.dictionary.location.Get", {
        wheres: [{ column: "subCode", value: item.code }],
        limit: 1,
      });

      if (existing && existing.length > 0) {
        // 已存在,更新耗材
        let { id, ...otherFields } = existing[0]; // 解构出id字段
        Process("models.hv3.dictionary.location.Update", existing[0].id, {
          ...otherFields, // 更新其他字段
        });
        skipCount++;
        return;
      }

      // 从总字典表获取数据
      const consumable = Process("models.hv3.dictionary.all.Get", {
        wheres: [{ column: "id", value: item.id }],
        limit: 1,
      })[0];
      if (consumable) {
        // 插入本地字典表
        Process("models.hv3.dictionary.location.Create", {
          ...consumable,
        });
        successCount++;
      } else {
        errorCount++;
      }
    });

    return Process(
      "scripts.return.Success",
      `成功添加 ${successCount} 个耗材, 跳过 ${skipCount} 个已存在的耗材, ${errorCount} 个耗材未在所有耗材字典中`,
      "请求成功"
    );
  } catch (error) {
    // 增强唯一性约束错误处理
    const message = error.message.includes("UNIQUE")
      ? "这个耗材已存在"
      : `操作失败: ${error.message}`;

    return Process("scripts.return.Error", null, 404, message);
  }
}

// 获取本地耗材字典所有数据
function getLocalStockDictAll(params) {
  try {
    let { page, pagesize, name, code, spec, type, brand, manufacturer } =
      params;
    let options = [];
    if (name) {
      options.push({ column: "name", value: name, op: "match" });
    }
    if (code) {
      options.push({ column: "subCode", value: code, op: "match" });
    }
    if (spec) {
      options.push({ column: "specifiacation", value: spec, op: "match" });
    }
    if (type) {
      options.push({ column: "dictionaryStatus", value: type });
    }
    if (brand) {
      options.push({ column: "brand", value: brand, op: "match" });
    }
    if (manufacturer) {
      options.push({
        column: "manufacturer",
        value: manufacturer,
        op: "match",
      });
    }

    let result = Process(
      "models.hv3.dictionary.location.Paginate",
      {
        select: [
          "id",
          "subCode",
          "name",
          "specifiacation",
          "dictionaryStatus",
          "brand",
          "manufacturer",
          "salePrice",
          "purchasePrice",
          "unit",
          "manufacturer",
          "salePrice",
          "sellPkgSpec",
          "sellPkgUnit",
          "sellPkgUnitNum",
          "dsEpName"
        ],
        wheres: options,
      },
      page,
      pagesize
    );

    return Process(
      "scripts.return.Success",
      {
        items: result.data,
        total: result.total,
        page: result.page,
        pagesize: result.pagesize,
      },
      "操作成功"
    );
  } catch (error) {
    log.Error("获取本地耗材字典所有数据失败: %v", error.message);
    return Process(
      "scripts.return.Error",
      null,
      "500",
      `操作失败: ${error.message}`
    );
  }
}

// 从本地耗材字典中删除耗材
function deleteLocalStockDict(params) {
  try {
    let { idList } = params;

    if (idList.length == 0) {
      return Process(
        "scripts.return.Error",
        null,
        "400",
        "参数错误，请传入要删除的耗材ID列表"
      );
    }
    let successCount = 0; // 成功删除的数量
    let errorCount = 0; // 错误删除的数量
    let notFoundCount = 0; // 未找到的数量

    // 遍历所有传入的耗材ID
    idList.forEach((item) => {
      // 检查本地字典是否存在
      const existing = Process("models.hv3.dictionary.location.Get", {
        select: ["id"],
        wheres: [{ column: "id", value: item }],
        limit: 1,
      });
      if (existing && existing.length > 0) {
        // 存在，删除
        Process("models.hv3.dictionary.location.Destroy", item);
        successCount++;
      } else {
        notFoundCount++; // 未找到
      }
    });
    return Process(
      "scripts.return.Success",
      `成功删除 ${successCount} 个耗材`,
      "请求成功"
    );
  } catch (error) {
    log.Error("删除本地字典操作失败: %v", error.message);
    return Process(
      "scripts.return.Error",
      null,
      "500",
      `删除本地字典操作失败: ${error.message}`
    );
  }
}

// 从本地耗材字典导入耗材信息
function importLocalStockDict(targetModel) {
  try {
    if (!targetModel) {
      return Process(
        "scripts.return.Error",
        null,
        500,
        "参数错误：缺少targetModel参数"
      );
    }
    // 获取本地字典所有耗材
    const localConsumables = Process("models.hv3.dictionary.location.Get", {
      select: [
        "id",
        "subCode",
        "name",
        "specifiacation",
        "dictionaryStatus",
        "brand",
        "manufacturer",
        "salePrice",
        "purchasePrice",
        "unit",
        "manufacturer",
        "salePrice",
        "sellPkgSpec",
        "sellPkgUnit",
        "sellPkgUnitNum",
        "dsEpName"
      ],
      limit: 100000,
    });

    // 根据targetModel确定目标模型
    const modelMap = {
      expire: "hv3.setting.expire",
      stock: "hv3.setting.stock",
    };

    if (!modelMap[targetModel]) {
      return Process(
        "scripts.return.Error",
        null,
        500,
        "参数错误：无效的targetModel值"
      );
    }

    let successCount = 0;

    localConsumables.forEach((consumable) => {
      // 检查目标表是否存在该耗材
      const existing = Process(`models.${modelMap[targetModel]}.Get`, {
        wheres: [{ column: "code", value: consumable.subCode }],
        limit: 1,
      });

      // 公共字段映射
      const baseFields = {
        name: consumable.name,
        code: consumable.subCode,
        spec: consumable.specifiacation,
        brand: consumable.brand,
        manufacturer: consumable.manufacturer,
        unit: consumable.unit,
      };

      // 根据不同模型处理特殊字段
      const modelData =
        targetModel === "expire"
          ? {
            ...baseFields,
            expiryWarningTime:
              existing.length > 0
                ? existing[0]?.expiryWarningTime
                : Process("models.hv3.setting.business.get", {})[0]
                  .expiryWarningDefaultValue, // 初始化效期预警时间为空
          }
          : {
            ...baseFields,
            quantityReplenishment: existing[0]?.quantityReplenishment || null, // 初始化补货数量为空
            participateInApplication: true, // 参与应用
            safeStockQuantity: existing[0]?.safeStockQuantity || null,
            maxStockQuantity: existing[0]?.maxStockQuantity || null,
            reorderPointQuantity: existing[0]?.reorderPointQuantity || null,
            sellPkgSpec: consumable.sellPkgSpec || null, // 销售包装规格 (可选),
            sellPkgUnit: consumable.sellPkgUnit || null, // 销售包装单位 (可选)
            sellPkgUnitNum: consumable.sellPkgUnitNum || null, // 销售包装数量 (可选)
          };

      if (existing && existing.length > 0) {
        // 更新现有记录
        Process(
          `models.${modelMap[targetModel]}.Update`,
          existing[0].id,
          modelData
        );
      } else {
        // 创建新记录
        Process(`models.${modelMap[targetModel]}.Create`, modelData);
      }
      successCount++;
    });

    return Process("scripts.return.Success", `成功导入 ${successCount} 条记录`, null, "请求成功");
  } catch (error) {
    return Process(
      "scripts.return.Error",
      null,
      "500",
      `导入失败: ${error.message}`
    );
  }
}
