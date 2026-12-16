/**
 * 本地耗材字典相关方法
 * @author zlr
 */

// 从库存汇总唯一 code，匹配所有耗材字典并走自动添加链路批量落入本地字典
function syncFromInventory(params) {
  try {
    // 1) 收集库存唯一 code（默认全量，不做过滤）
    const query = new Query("default");
    const inv = query.Get({
      from: "inventory",
      select: ["code"],
      wheres: [
        // 仅在库/出库以外的有效记录才有意义；如需扩大范围，可去掉 type 条件
        { column: "code", op: "ne", value: null }
      ],
      limit: 500000
    }) || [];

    const codes = Array.from(new Set(inv.map(i => i.code).filter(Boolean)));
    if (codes.length === 0) {
      return Process("scripts.return.Success", { added: 0, skipped: 0, notMatched: 0, samples: [] }, "无可添加的库存耗材");
    }

    // 2) 批量查询 All 字典，按 subCode 命中
    let IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    const allDict = [];
    for (let i = 0; i < codes.length; i += IN_BATCH_SIZE) {
      const chunk = codes.slice(i, i + IN_BATCH_SIZE);
      const part = Process("models.hv3.dictionary.all.Get", {
        wheres: [{ column: "subCode", value: chunk, op: "in" }],
        select: ["id", "subCode"],
        limit: 500000
      }) || [];
      part.forEach((row) => allDict.push(row));
    }

    if (allDict.length === 0) {
      return Process("scripts.return.Success", { added: 0, skipped: 0, notMatched: codes.length, samples: codes.slice(0, 20) }, "库存中的code未在所有耗材字典中命中");
    }

    // 3) 构造 idLists 走既有自动添加链路
    const idLists = allDict.map(d => ({ id: d.id, code: d.subCode }));

    // 批处理避免 payload 过大（与 addLocalStockDict 兼容一次性处理）
    const BATCH = 1000;
    let added = 0, skipped = 0, notFound = 0;
    for (let i = 0; i < idLists.length; i += BATCH) {
      const batch = idLists.slice(i, i + BATCH);
      const ret = Process("scripts.hv3.dictionary.location.addLocalStockDict", { idLists: batch });
      // addLocalStockDict 返回字符串或 Success 对象，做容错解析
      // 标准返回结构：{ status, message, data }，其中 data 为类似
      // "成功添加 X 个耗材, 跳过 Y 个已存在的耗材, Z 个耗材未在所有耗材字典中" 的字符串
      const payload = ret && typeof ret === 'object' ? ret.data : ret;
      const text = typeof payload === 'string' ? payload : (ret?.message || "");
      // 解析数字（兼容中英文提示格式）：成功/跳过/未找到
      const m = (text || "").match(/成功添加\s+(\d+)\s+个.*?跳过\s+(\d+)\s+个.*?(\d+)\s+个/);
      if (m) {
        added += Number(m[1] || 0);
        skipped += Number(m[2] || 0);
        notFound += Number(m[3] || 0);
      }
    }

    // 4) 未命中 All 的 code 统计
    const matchedSet = new Set(allDict.map(d => d.subCode));
    const notMatchedList = codes.filter(c => !matchedSet.has(c));

    return Process("scripts.return.Success", {
      added,
      skipped,
      notMatched: notMatchedList.length,
      samples: notMatchedList.slice(0, 20)
    }, "请求成功");
  } catch (e) {
    log.Error("%v", "同步库存到本地字典失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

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

    if(targetModel==="stock") {
      const invalid="trim(coalesce(brand,''))='' OR trim(coalesce(sellPkgSpec,''))='' OR trim(coalesce(sellPkgUnit,''))='' OR coalesce(sellPkgUnitNum,0)<1";
      const rows=new Query("default").Get({sql:{stmt:"SELECT id FROM LocationDictionary d WHERE deleted_at IS NULL "+
        "AND NOT EXISTS(SELECT 1 FROM stockWarning w WHERE w.code=d.subCode) AND ("+invalid+
        " OR EXISTS(SELECT 1 FROM AllConsumablesDictionary a WHERE a.subCode=d.subCode AND a.deleted_at IS NULL AND ("+invalid+"))) LIMIT 1"}});
      if(rows.length) return Process("scripts.return.Error",null,409,"请先补齐字典品牌及销售包装信息，未导入预警");
    }
    localConsumables.forEach((consumable) => {
      // 检查目标表是否存在该耗材
      const existing = Process(`models.${modelMap[targetModel]}.Get`, {
        wheres: [{ column: "code", value: consumable.subCode }],
        limit: 1,
      });

      if(existing.length) return; // 导入只新增，保留本地设置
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
