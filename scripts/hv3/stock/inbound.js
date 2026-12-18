/**
 * 入库，取用相关操作
 * @author zlr
 */

/**
 * 有单入库字段统一补齐：
 * - 永远以后端为准，不信任前端传入的 manufacturer / brand / unit；
 * - 先按 code 使用耗材字典补齐（若命中字典，则不再走 SPD）；
 * - 仅对“字典完全不存在的 code”调用 SPD 唯一码查询兜底；
 * - SPD 查询或补齐失败时，整单失败。
 *
 * 说明：
 * - 这里只负责补齐单条入库请求中的 items 字段，不做持久化；
 * - manufacturer / brand / unit 只能来自字典或 SPD，不允许用其它兜底逻辑。
 * @param {Array} rawItems 入库明细
 * @param {number|string} bindingId SmartCabinetBinding.id，表示选中的SPD仓库
 */
function enrichInboundItemsWithDictAndSpd(rawItems, bindingId) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("请传入有效的耗材清单");
  }

  // 第一步：基础清洗 + 必填校验 + 丢弃前端传入的厂家/品牌/单位
  const cleaned = rawItems.map((item, idx) => {
    const rfid = (item.rfid || "").toString().trim();
    const code = (item.code || "").toString().trim();
    if (!rfid) {
      throw new Error(`第 ${idx + 1} 条耗材缺少 rfid`);
    }
    if (!code) {
      throw new Error(`RFID ${rfid} 缺少耗材子码 code`);
    }
    return {
      ...item,
      rfid,
      code,
      // 这三个字段只允许由字典或 SPD 补齐，前端值一律丢弃
      dictionaryID: 0,
      manufacturer: null,
      brand: null,
      unit: null,
    };
  });

  // 第二步：按 code 批量使用耗材字典补齐（字典优先，命中即视为“官方定义”）
  const uniqueCodes = Array.from(
    new Set(cleaned.map((it) => it.code).filter((c) => !!c))
  );
  const dictHitCodes = new Set();
  const dictRecords = Object.create(null);

  if (uniqueCodes.length > 0) {
    try {
      const dictMap = new Map(Process("scripts.hv3.dictionary.all.lookupEntries", uniqueCodes));
      if (dictMap && typeof dictMap.forEach === "function") {
        dictMap.forEach((dict, subCode) => {
          if (dict && subCode) {
            dictHitCodes.add(subCode);
            dictRecords[subCode] = dict;
          }
        });
      }
    } catch (e) {
      throw new Error("本地字典暂不可用或子码重复，请核对");
    }
  }

  let items = cleaned.map((item) => {
    const dict = dictRecords[item.code];
    if (dict) {
      // 只要命中字典，就完全以字典为准，不再考虑 SPD 兜底
      return {
        ...item,
        name: dict.name || item.name || "",
        spec: dict.specifiacation || item.spec || "",
        unit: dict.unit || null,
        manufacturer: dict.manufacturer || null,
        brand: dict.brand || null,
        dictionaryID: dict.id || 0,
      };
    }
    return item;
  });

  // 第三步：仅对“字典完全没有记录的 code”调用 SPD 唯一码查询兜底
  const needSpdItems = items.filter((it) => !dictHitCodes.has(it.code));
  if (needSpdItems.length > 0) {
    const rfids = needSpdItems.map(it=>it.rfid);
    if(new Set(rfids).size!==rfids.length || rfids.some(r=>r.includes(",")))
      throw new Error("单内标签重复或格式错误");
    const binding = () => {
      const row = new Query("default").Get({sql:{
        stmt:"SELECT rpId,groupType FROM SmartCabinetBinding WHERE id=?",args:[Number(bindingId)]}})[0];
      if(!row || !/^[1-9]\d*(\.0+)?$/.test(String(row.rpId)) || !(Number(row.groupType)>0))
        throw new Error("请核对 SPD 仓库绑定");
      return JSON.stringify([row.rpId,row.groupType]);
    };
    const before = binding();
    const spdMap = Object.create(null);
    const started = Date.now();
    for(let at=0; at<rfids.length; at+=200) {
      const part=rfids.slice(at,at+200);
      let response;
      try { response=Process("scripts.hv3.spd.spd.queryStock",part.join(","),bindingId); }
      catch(e) { throw new Error("SPD 唯一码查询暂不可用，请使用原提交编号重试"); }
      if(!response || response.status!==200 || !Array.isArray(response.data?.items) || Date.now()-started>8000)
        throw new Error("SPD 唯一码查询暂不可用，请使用原提交编号重试");
      for(const item of response.data.items) {
        const tag=String(item?.rfid||"").trim();
        if(!part.includes(tag) || spdMap[tag]) throw new Error("SPD 返回的标签无效或重复，请核对");
        spdMap[tag]=item;
      }
    }
    if(before!==binding()) throw new Error("SPD 仓库已变更，请使用原提交编号重试");

    // 任意一个 RFID 未命中 SPD，则视为整单失败
    const missing = rfids.filter((r) => !spdMap[String(r)]);
    if (missing.length > 0) {
      throw new Error("SPD 未返回以下 RFID 的耗材信息: " + missing.join(","));
    }

    items = items.map((item) => {
      if (dictHitCodes.has(item.code)) {
        // 字典已命中，严格按照“字典优先”原则，不再被 SPD 覆盖
        return item;
      }
      const s = spdMap[String(item.rfid)];
      if([s.code,s.subCode].some(c=>c!=null && String(c).trim() && String(c).trim()!==item.code))
        throw new Error("SPD 子码不符，整批未入库："+item.rfid);
      const qty=[item.quantity,item.number,item.num].find(v=>v!=null && v!=="") ?? 1;
      if([s.quantity,s.number,s.num].some(n=>n!=null && n!=="" && Number(n)!==Number(qty)))
        throw new Error("SPD 数量不符，整批未入库："+item.rfid);
      const spdPrice = s.price != null && String(s.price).trim() !== "" ? s.price : item.price;
      return {
        ...item,
        name: s.name || item.name || "",
        spec: s.spec || item.spec || "",
        unit: String(s.unit||"").trim(),
        manufacturer: String(s.manufacturer||"").trim(),
        brand: String(s.brand||"").trim(),
        spsId: s.spsId != null ? s.spsId : item.spsId,
        price: spdPrice,
      };
    });
  }

  // 第四步：最终校验——厂家和单位为必填，品牌可选
  const invalid = items.filter(it => !String(it.manufacturer||"").trim() || !String(it.unit||"").trim());
  if (invalid.length > 0) {
    const badRfids = invalid.map((it) => it.rfid).join(",");
    throw new Error("以下 RFID 厂家或单位缺失，已阻止入库: " + badRfids);
  }

  // 第五步：对实时查 SPD 补齐但本地字典缺码的子码，自动建立本地字典记录并回填合法 dictionaryID
  const unresolvedItems = items.filter((it) => !Number.isSafeInteger(Number(it.dictionaryID)) || Number(it.dictionaryID) < 1);
  if (unresolvedItems.length > 0) {
    const ensured = new Map(Process("scripts.hv3.dictionary.all.ensureSpdFallbackEntries", unresolvedItems));
    items = items.map((it) => {
      if (Number.isSafeInteger(Number(it.dictionaryID)) && Number(it.dictionaryID) >= 1) return it;
      const localId = ensured.get(it.code);
      return localId ? { ...it, dictionaryID: Number(localId) } : it;
    });
  }

  return items;
}

/**
 * 校验目标地点为启用的中心库（type=center）
 * @param {string|number} target_location_id
 */
function ensureCenterLocation(target_location_id) {
  const id = Number(target_location_id);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error("target_location_id 非法");
  }
  const loc = Process("models.hv3.stock.locations.Find", id, {
    select: ["id", "name", "type", "is_active"]
  });
  if (!loc) {
    throw new Error("目标地点不存在");
  }
  if (loc.is_active === false) {
    throw new Error("目标地点未启用");
  }
  if (loc.type !== "center") {
    throw new Error("目标地点必须为中心库(type=center)");
  }
  return loc;
}

// 有单入库和无单入库
/**
 * 有单入库
 * @param {object} params - 入库参数
 * @param {string} params.userID - 用户ID
 * @param {string} params.type - 入库类型，'hasOrder' 或 'noOrder'
 * @param {object[]} params.items - 入库项数组，包含 rfid、cabinetID、name、quantity、unit、price、totalPrice、remark 等字段
 * @returns {object} 操作结果
 */
function hasOrderAddStock(params) {
  // 旧客户端只能识别整单成功或失败。带提交编号的客户端支持逐标签回执。
  if (params && !params.request_id && Process("scripts.hv3.stock.pda_operation.siteRules"))
    return prepareSubmission(params, true);
  return Process("scripts.hv3.stock.pda_operation.submit", "inbound", params);
}

// 有单入库时，计量单位以 SPD 待入库单（pendingInboundOrder.unit）为准，
// 避免本地耗材字典单位与 SPD 待办单位口径不一致导致验收被拦截。
function applySpdPendingUnits(items) {
  const rfids = Array.from(new Set(items.map((it) => it.rfid).filter(Boolean)));
  if (!rfids.length) return items;
  let batchSize = 900;
  try {
    batchSize = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', 50000);
  } catch (e) {
    batchSize = 900;
  }
  const byRfid = new Map();
  const db = new Query('default');
  for (let i = 0; i < rfids.length; i += batchSize) {
    const chunk = rfids.slice(i, i + batchSize);
    const rows =
      db.Get({
        sql: {
          stmt:
            "SELECT rfid, orderNo, unit FROM pendingInboundOrder " +
            "WHERE type='pending' AND deleted_at IS NULL AND rfid IN (SELECT value FROM json_each(?))",
          args: [JSON.stringify(chunk)]
        }
      }) || [];
    for (const row of rows) {
      const tag = String(row.rfid || '').trim();
      if (!tag) continue;
      const list = byRfid.get(tag) || [];
      list.push(row);
      byRfid.set(tag, list);
    }
  }
  return items.map((item) => {
    const matches = byRfid.get(item.rfid);
    if (!matches || matches.length !== 1) return item;
    const pending = matches[0];
    if (item.orderNo && String(pending.orderNo || '') !== item.orderNo) return item;
    const spdUnit = String(pending.unit || '').trim();
    if (!spdUnit) return item;
    return { ...item, unit: spdUnit };
  });
}

function prepareSubmission(params, legacyClient = false) {
  try {
    const { userID, type, items, target_location_id, bindingId } = params;

    // 参数校验增强
    if (!items || !Array.isArray(items) || items.length === 0) {
      return Process('scripts.return.Error', null, 400, '请传入有效的耗材清单');
    }

    // 判断type是否为 hasOrder 或 noOrder
    if (!['hasOrder', 'noOrder'].includes(type)) {
      return Process(
        'scripts.return.Error',
        null,
        400,
        "type 参数错误，应为 'hasOrder' 或 'noOrder'"
      );
    }

    // 位置必填校验
    if (!target_location_id || String(target_location_id).trim().length === 0) {
      return Process('scripts.return.Error', null, 400, 'target_location_id 不能为空');
    }
    // 目标地点必须为启用的中心库
    try {
      ensureCenterLocation(target_location_id);
    } catch (e) {
      return Process('scripts.return.Error', null, 400, e.message);
    }

    // SPD仓库(bindingId)必填校验
    if (!bindingId) {
      return Process('scripts.return.Error', null, 400, '请选择SPD仓库(bindingId不能为空)');
    }

    const user = Process('models.admin.user.Get', {
      wheres: [{ column: 'id', value: userID }]
    })[0];
    if (!user) {
      return { status: 400, message: '用户不存在', data: null };
    }

    // 获取系统配置（移出循环）
    const systemConfig = Process('models.hv3.setting.business.Get', {
      select: ['onShelfInboundMethod']
    })[0];
    if (systemConfig.onShelfInboundMethod !== type) {
      const method = systemConfig.onShelfInboundMethod === 'hasOrder' ? '有单入库' : '无单入库';
      return Process(
        'scripts.return.Error',
        null,
        400,
        `入库方式不匹配，当前系统设置的入库方式是：${method}`
      );
    }

    // 统一字段补齐：字典优先，其次 SPD，彻底丢弃前端传入的厂家/品牌/单位兜底
    let enrichedItems = [];
    try {
      enrichedItems = enrichInboundItemsWithDictAndSpd(items, bindingId);
    } catch (e) {
      const transient=/暂不可用|已变更|SPD 返回的标签|超时|timeout|database is locked/i.test(e.message);
      return Process("scripts.return.Error",null,transient?503:400,e.message || "入库明细补齐失败");
    }

    let checked = enrichedItems.map(item => ({
      ...item, orderNo: item.orderNo || params.orderNo || ""
    }));
    if (checked.some(item => params.orderNo && item.orderNo !== params.orderNo))
      return Process("scripts.return.Error", null, 409, "明细和主单的待入库单号不一致");
    if (type === 'hasOrder') {
      checked = applySpdPendingUnits(checked);
    }
    if (legacyClient || Process("scripts.hv3.stock.pda_operation.siteRules")) {
      const review = new Query("default").Get({ sql: {
        stmt: "SELECT DISTINCT j.value AS tag FROM json_each(?) j JOIN consumableLog c ON c.rfid=j.value",
        args: [JSON.stringify(checked.map(x => x.rfid))]
      }});
      if (review.length)
        return Process("scripts.return.RError", {rfids: review.map(r => r.tag), committed: 0},
          409, "整批未入库。请移除已消耗或退费的标签，核对后单独提交其余标签");
    }
    const missing = unresolvedDictionary(checked);
    if (missing) return missing;
    if (legacyClient) {
      try {
        submitInbound([{cabinetID: bindingId, items: checked}], userID, type, target_location_id);
        return buildResultResponse(checked.length, []);
      } catch (error) {
        return Process("scripts.return.Error", null, 409, "入库未确认，请核实标签、件数和待办后重试");
      }
    }

    // 批量查询库存数据，避免N次单独查询
    const allRfids = enrichedItems.map((item) => item.rfid).filter((rfid) => rfid);

    let existingInventoryMap = {};

    if (allRfids.length > 0) {
      let IN_BATCH_SIZE = 50000;
      try {
        IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
      } catch (e) {
        IN_BATCH_SIZE = 900;
      }
      const existingInventories = [];
      for (let i = 0; i < allRfids.length; i += IN_BATCH_SIZE) {
        const chunk = allRfids.slice(i, i + IN_BATCH_SIZE);
        const part =
          Process('models.hv3.stock.inventory.Get', {
            wheres: [{ column: 'rfid', value: chunk, op: 'in' }],
            limit: chunk.length
          }) || [];
        part.forEach((inv) => existingInventories.push(inv));
      }

      existingInventories.forEach((inventory) => {
        existingInventoryMap[inventory.rfid] = inventory;
      });
      console.log(
        `批量查询库存：查询 ${allRfids.length} 个RFID，找到 ${existingInventories.length} 条现有记录`
      );
    }

    const accepted = [],
      rejected = [];
    const orderNo = 'IN' + params.request_id;
    const cabinetID = Number(bindingId),
      location = Number(target_location_id);
    const changes = {
      updates: [],
      inserts: [],
      inboundHeaders: [],
      inboundItems: [],
      pending: [],
      movements: []
    };
    const seen = new Set();
    for (const item of checked) {
      if (seen.has(item.rfid))
        return { status: 400, message: '单内标签重复：' + item.rfid, data: null };
      seen.add(item.rfid);
      const stock = existingInventoryMap[item.rfid];
      if (stock) {
        rejected.push({ rfid: item.rfid, reason: '已存在库存中' });
        continue;
      }
      const quantities = [item.quantity, item.number, item.num]
        .filter(v => v != null && v !== '').map(Number);
      const qty = quantities.length ? quantities[0] : 1;
      if (!Number.isSafeInteger(qty) || qty <= 0 || quantities.some(value => value !== qty))
        return { status: 409, message: '件数无效或不一致', data: null };
      accepted.push(item.rfid);
      const row = {
        ...item,
        orderNo,
        cabinetID,
        number: qty,
        sourceOrderNo: String(item.orderNo || ''),
        dictionaryID: Number(item.dictionaryID),
        price: item.price || 0,
        name: item.name || '',
        code: item.code || '',
        spec: item.spec || '',
        brand: item.brand || '',
        unit: item.unit || '',
        manufacturer: item.manufacturer || '',
        batch: item.batch || '',
        productionDate: item.productionDate || '',
        expiryDate: item.expiryDate || ''
      };
      changes.inserts.push({
        ...row, status: 'inStock', current_location_id: location, expiryStatus: 'normal'
      });
      if (type === 'hasOrder') changes.pending.push({ rfid: item.rfid, cabinetID });
      changes.inboundItems.push(row);
      changes.movements.push({
        orderNo,
        rfid: item.rfid,
        operation_type: 'Inbound',
        status_to: 'inStock',
        location_to_id: location,
        operator_id: Number(userID)
      });
    }
    if (accepted.length)
      changes.inboundHeaders.push({
        orderNo,
        userID: Number(userID),
        orderType: type,
        number: accepted.length,
        cabinetID,
        operationType: 'inbound',
        time: Process('scripts.hv3.utils.time.testCurrentTimeInTimezone')
      });
    return {
      changes,
      receipt: {
        status: rejected.length ? 207 : 200,
        message: '入库成功 ' + accepted.length + ' 件，待核对 ' + rejected.length + ' 件',
        data: { accepted, rejected }
      }
    };
  } catch (error) {
    return { status: 500, message: error.message, data: null };
  }
}

// Use the same quantities and labels for the stock row, detail and movement.
// A single statement also covers all cabinets in a no-order submission.
// SPD.id / spsId 是外部标识，inventory.dictionaryID 只能引用本地字典主键。
// 返回可重试状态，不保存失败回执。字典独立补齐后可按原请求编号重试。
function unresolvedDictionary(items) {
  const codes=Array.from(new Set(items.filter(i=>!Number.isSafeInteger(Number(i.dictionaryID)) ||
    Number(i.dictionaryID)<1).map(i=>i.code)));
  if (!codes.length) return null;
  return {status:503, message:"本地耗材字典缺码，整单未入库。请独立补齐字典后重试原单（"+
    codes.slice(0,5).join("、")+"，共 "+codes.length+" 个编码）",data:{missingCodes:codes,committed:0}};
}

function submitInbound(groups, userID, type, target) {
  const seen = new Set();
  const docs = groups.map(g=>{
    const cab = Number(g.cabinetID);
    if (!Number.isInteger(cab) || cab<=0) throw new Error("仓库无效");
    const items = g.items.map(item=>{
      const rfid = String(item.rfid || "").trim();
      const code = String(item.code || "").trim();
      if (!rfid || !code || seen.has(rfid)) throw new Error("空标签、缺少编码或标签重复");
      seen.add(rfid);
      const values = [item.quantity,item.number,item.num].filter(v=>v!=null && v!=="").map(Number);
      const qty = values.length ? values[0] : 1;
      if (!Number.isSafeInteger(qty) || qty<=0 || values.some(x=>x!==qty))
        throw new Error("件数无效或不同字段件数不符");
      return {rfid,code,qty,orderNo:String(item.orderNo||""),price:item.price||0,unit:item.unit||"",spec:item.spec||"",name:item.name||"",
        brand:item.brand||"",manufacturer:item.manufacturer||"",batch:item.batch||"",
        dictionaryID:Number(item.dictionaryID),expiryDate:item.expiryDate||"",productionDate:item.productionDate||""};
    });
    return {cab,items,no:Process("scripts.hv3.log.operation.generateOrderNo","inbound")};
  });
  const stamp = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  new Query("default").Run({sql:{
    stmt:"INSERT INTO legacy_inbound(doc,actor,loc,mode,stamp) SELECT value,?,?,?,? FROM json_each(?)",
    args:[Number(userID),Number(target),type,stamp,JSON.stringify(docs)]}});
}

function buildResultResponse(success, errors) {
  if (errors.length > 0) {
    return Process(
      "scripts.return.Error",
      JSON.stringify(errors),
      200,
      `${success}个耗材入库成功，失败${errors.length}个`
    );
  }
  return Process(
    "scripts.return.Success",
    `${success}个耗材入库成功`,
    "操作成功"
  );
}

// 按货柜进行分类 返回格式{ cabinetID: 1，list: []}
function classifyByCabinet(items) {
  // 初始化一个空对象，用于存储按货柜分类的结果
  let result = {};

  // 遍历每个物品
  items.forEach((item) => {
    //  如果CabinetID 存在result 对象中，需要将item 追加到result[CabinetID].list 数组中。
    //  如果CabinetID 不存在result 对象中，需要创建一个新的对象，将CabinetID 作为键，list 数组作为值，然后将item 追加到list 数组中。
    if (result[item.cabinetID]) {
      result[item.cabinetID].list.push(item);
    } else {
      result[item.cabinetID] = {
        cabinetID: item.cabinetID,
        list: [item],
      };
    }
  });
  // 转换成数组进行返回
  return Object.values(result);
}

// 无单入库需要判断当前系统设置的入库方式是无单入库还是有单入库
// 无单入库 - 参数是新入库的耗材信息 queryStock
function noOrderAddStock(params) {
  let { userID, type, items, target_location_id, bindingId } = params;
  // 判断当前系统设置的入库方式是无单入库还是有单入库，是否与入参的type一致
  let systemConfig = Process("models.hv3.setting.business.Get", {
    select: ["onShelfInboundMethod"],
  })[0];
  if (systemConfig.onShelfInboundMethod !== "noOrder" || type !== "noOrder") {
    return Process(
      "scripts.return.Error",
      `当前系统设置的入库方式是：${systemConfig.onShelfInboundMethod === "hasOrder"
        ? "有单入库"
        : "无单入库"
      }`,
      400,
      "参数格式错误：type不一致"
    );
  }

  // 位置必填
  if (!target_location_id || String(target_location_id).trim().length === 0) {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "参数格式错误：target_location_id 不能为空"
    );
  }
  // 目标地点必须为启用的中心库
  try {
    ensureCenterLocation(target_location_id);
  } catch (e) {
    return Process("scripts.return.Error", null, 400, e.message);
  }

  // 失败记录
  let errorItems = [];
  let successCount = 0; //入库成功数量
  let failCount = 0; //入库失败数量
  // 统一使用服务器时间
  const created_at = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

  // 第一阶段：收集所有SPD查询结果（事务外）
  let allItemsToInsert = [];  // 待入库的所有耗材
  let itemsByCabinet = [];    // 按货柜分组，用于日志记录

  items.forEach((item) => {
    const rfids = item.codeList.join(",");
    try {
      const result = Process("scripts.hv3.spd.spd.queryStock", rfids, bindingId || null);
      if (result.status === 200) {
        // 收集待入库数据
        const cabinetItems = [];
        result.data.items.forEach((stock) => {
          const itemData = {
            name: stock.name,
            code: stock.code,
            unit: stock.unit,
            quantity: stock.quantity,
            supplier: stock.supplier,
            price: stock.price,
            expiryDate: stock.expiryDate,
            batch: stock.batch,
            brand: stock.brand,
            manufacturer: stock.manufacturer,
            num: stock.num, number: stock.number,
            productionDate: stock.productionDate,
            rfid: stock.rfid,
            serialNumber: stock.serialNumber,
            sn: stock.sn,
            spec: stock.spec,
            sphCode: stock.sphCode,
            sphId: stock.sphId,
            spsId: stock.spsId,
            cabinetID: item.cabinetID,
            status: "inStock",
            current_location_id: String(target_location_id),
            expiryStatus: "normal",
          };
          allItemsToInsert.push(itemData);
          cabinetItems.push(itemData);
        });
        // 按货柜分组保存，用于后续日志记录
        if (cabinetItems.length > 0) {
          itemsByCabinet.push({
            cabinetID: item.cabinetID,
            items: cabinetItems,
            originalSpdItems: result.data.items
          });
        }
      } else {
        Process("scripts.hv3.log.error.addErrorLog", {
          cabinetID: item.cabinetID,
          reason: result.message + "数据内容：" + JSON.stringify(item.codeList),
          status: "",
          type: "spdException",
          position: "spd 根据院内码获取耗材信息接口",
        });
        errorItems.push({
          cabinetID: item.cabinetID,
          codeList: item.codeList,
          reason: `SPD查询失败: ${result.message}`,
        });
      }
    } catch (error) {
      errorItems.push({
        cabinetID: item.cabinetID,
        codeList: item.codeList,
        reason: error.message,
      });
    }
  });


  if (!allItemsToInsert.length)
    return Process("scripts.return.Error",null,409,"SPD 未返回完整的无单入库数据，未入库");


  try {
    if (errorItems.length) return Process("scripts.return.Error",null,409,"SPD 返回不完整，整单未入库");
    const wanted = items.reduce((out,it)=>out.concat(it.codeList),[]).map(String).sort();
    const got = allItemsToInsert.map(it=>String(it.rfid)).sort();
    if (JSON.stringify(wanted)!==JSON.stringify(got))
      return Process("scripts.return.Error",null,409,"SPD 标签清单不匹配，整单未入库");
    const dict = new Map(Process("scripts.hv3.dictionary.all.lookupEntries", allItemsToInsert.map(i=>i.code)));
    const needAutoDict = [];
    for (const item of allItemsToInsert) {
      const code = String(item.code||"").trim();
      const row=dict.get(code);
      if (!row) {
        needAutoDict.push(item);
        continue;
      }
      if ((item.spsId && Number(row.spsId) > 0 && String(item.spsId)!==String(row.spsId)) ||
          ["manufacturer","unit"].some(k=>String(item[k]||"").trim()!==String(row[k]||"").trim()) ||
          (item.spec && row.specifiacation && item.spec.trim()!==row.specifiacation.trim()))
        return Process("scripts.return.Error",null,409,"SPD 标签与本地字典不符，整单未入库");
      item.dictionaryID=row.id;
    }
    if (needAutoDict.length > 0) {
      const ensured = new Map(Process("scripts.hv3.dictionary.all.ensureSpdFallbackEntries", needAutoDict));
      for (const item of needAutoDict) {
        const localId = ensured.get(String(item.code||"").trim());
        if (localId) item.dictionaryID = Number(localId);
      }
    }
    const missing=unresolvedDictionary(allItemsToInsert);
    if(missing) return missing;
    submitInbound(itemsByCabinet,userID,"noOrder",target_location_id);
    successCount=got.length;
  } catch(e) {
    return Process("scripts.return.Error",null,409,(e && e.message) ? "无单入库失败：" + e.message : "无单入库未确认，请核对待办和库存");
  }
  try {
    Process("scripts.hv3.stock.stock.updateExpiryStatus");
  } catch(e) {log.Error("%v","入库已提交，字典或效期刷新失败");}

  if (failCount > 0) {
    return Process(
      "scripts.return.Success",
      `${successCount} 个耗材入库成功， ${failCount} 个耗材,入库失败耗材具体详情： ${JSON.stringify(
        errorItems
      )}`,
      "请求成功"
    );
  }
  return Process(
    "scripts.return.Success",
    `${successCount} 个耗材入库成功`,
    "请求成功"
  );
}

// 无单入库事务函数：批量插入库存记录
// 注意：只使用 inventory 表实际存在的字段

function getSingleStockByRfid(rfid, bindingId) {
  try {
    if (!rfid) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要查询的耗材唯一码信息"
      );
    }

    // 先查询库存表；如果库存表没有，再查询待上架表；如果待上架表也没有，返回错误信息
    const stock = Process("models.hv3.stock.inventory.Get", {
      wheres: [{ column: "rfid", value: rfid }],
    })[0];
    if (stock) {
      // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
      return Process(
        "scripts.return.Success",
        { ...stock },
        "查询库存信息成功"
      );
    }
    // 从spd 获取：若传入bindingId则使用指定SPD仓库，否则兼容旧逻辑
    const result = Process("scripts.hv3.spd.spd.queryStock", rfid, bindingId || null);
    if (result.status === 200) {
      return Process("scripts.return.Success", result.data, "查询库存信息成功");
    } else {
      return Process("scripts.return.Error", null, 404, "未查询到库存信息");
    }
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function getStockByRfid_bak(rfid) {
  try {
    if (!rfid) {
      return Process(
        "scripts.return.Error",
        "请传入要查询的耗材唯一码信息",
        400,
        "参数格式错误：缺少必要字段"
      );
    }

    // 判断业务设置中是否开启了有单入库
    let systemConfig = Process("models.hv3.setting.business.Get", {
      select: ["onShelfInboundMethod"],
    })[0];

    // 先查询库存表；如果库存表没有，再查询待上架表；如果待上架表也没有，返回错误信息
    const stock = Process("models.hv3.stock.inventory.Get", {
      wheres: [
        { column: "rfid", value: rfid },
        { column: "status", value: "inStock", op: "notin" }, // 不能是 inStock 状态
      ],
    })[0];
    if (stock) {
      // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
      return Process(
        "scripts.return.Success",
        { ...stock },
        "查询库存信息成功"
      );
    }

    // 有单入库查询
    if (systemConfig.onShelfInboundMethod === "hasOrder") {
      const pendingInboundOrder = Process(
        "models.hv3.stock.pending_inbound_order.Get",
        {
          wheres: [{ column: "rfid", value: rfid }],
        }
      );
      if (pendingInboundOrder) {
        // 返回：该耗材已经入库，无法再次入库，并返回该耗材货柜信息 - 前端判断货柜位置 -判断用户是否是要进行移库操作
        return Process(
          "scripts.return.Success",
          pendingInboundOrder,
          "查询待上架耗材信息成功"
        );
      } else {
        return Process(
          "scripts.return.Error",
          null,
          404,
          "未查询到待上架耗材信息"
        );
      }
    } else {
      // 无单入库查询 - 从spd 获取
      const result = Process("scripts.hv3.spd.spd.queryStock", rfid);
      if (result.status === 200) {
        return Process(
          "scripts.return.Success",
          result.data,
          "查询库存信息成功"
        );
      } else {
        return Process("scripts.return.Error", null, 404, "未查询到库存信息");
      }
    }
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 归还操作
function returnHandle(params) {
  try {
    const { userID, returnList, openDoorTime, closeDoorTime, cabinetID } =
      params; // 解构参数

    if (returnList.length === 0) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "请传入要归还的耗材信息"
      );
    }
    returnList.forEach((item) => {
      // 调用入库日志方法（根据operation.js参数结构调整）
      Process("models.hv3.stock.inventory.Update", item.id, {
        status: "inStock",
      });
    });
    // 调用入库日志方法（根据operation.js参数结构调整）
    Process("scripts.hv3.log.operation. addTakeAndReturnLog", {
      userID,
      cabinetID, // 传入的是货柜ID
      openDoorTime, // 传入的是开门时间
      closeDoorTime, // 传入的是关门时间
      returnList: returnList, // 传入的是待入库的耗材信息
    });

    // 参数校验
  } catch (e) {
    log.Error("%v", "根据 rfid 获取待上架耗材信息:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

function getTakeReturnList(params) {
  try {
    const {
      page = 1,
      pagesize = 10,
      userID,
      date,
      recordOrderNumber,
      cabinetId,
      type,
    } = params;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.max(1, parseInt(pagesize, 10) || 10);
    const offset = (pageNum - 1) * pageSize;

    const whereParts = [];
    const args = [];

    if (type) {
      whereParts.push(' AND b.type = ?');
      args.push(String(type));
    }
    if (userID) {
      whereParts.push(' AND a.operatorId = ?');
      args.push(Number(userID));
    }
    if (cabinetId) {
      whereParts.push(' AND a.cabinetID = ?');
      args.push(Number(cabinetId));
    }
    if (date && date.length === 2) {
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
      const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
      whereParts.push(' AND a.openDoorTime BETWEEN ? AND ?');
      args.push(startTime, endTime);
    }
    if (recordOrderNumber) {
      whereParts.push(' AND a.id = ?');
      args.push(Number(recordOrderNumber));
    }

    const fromSql = `FROM TakeAndReturnLog a
      LEFT JOIN TakeAndReturnLogDetail b ON b.operationRecordId = a.id
      LEFT JOIN admin_user u ON a.operatorId = u.id
      LEFT JOIN Cabinet c ON a.cabinetID = c.id
      WHERE 1=1${whereParts.join('')}`;

    const query = new Query('default');

    // total
    const totalRow = query.Get({
      sql: { stmt: `SELECT COUNT(DISTINCT a.id) as total ${fromSql}`, args }
    })?.[0];
    const total = Number(totalRow?.total || 0);

    // page items
    const list = query.Get({
      sql: {
        stmt: `SELECT a.*, u.name as userName, c.name as cabName
          ${fromSql}
          GROUP BY a.id
          ORDER BY a.created_at DESC
          LIMIT ? OFFSET ?`,
        args: [...args, pageSize, offset]
      }
    }) || [];

    // 转换字段格式
    const items = list.map((item) => ({
      ...item,
      isTake: item.isTake > 0 ? true : false,
      isReturn: item.isReturn > 0 ? true : false,
      takeNum: item.takedNum,
      returnNum: item.returnNum,
      cabinet: { name: item.cabName || "" },
      user: { name: item.userName || "" },
    }));
    const data = {
      page: pageNum,
      pagesize: pageSize,
      total: total,
      items: items,
    };
    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单列表失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/** 获取归还记录列表（分页）
 *
 * @param.page {number} 页码
 * @param.pagesize {number} 每页数量
 * @param.userID {number} 用户ID
 * @param.date {Array} 日期范围，格式为 [startDate, endDate]
 * @param.recordOrderNumber {string} 记录单编号
 * @param.cabinetId {number} 货柜ID
 * @returns
 */
function getReturnOrder(params) {
  try {
    const {
      page = 1,
      pagesize = 10,
      userID,
      date,
      recordOrderNumber,
      cabinetId,
      type,
    } = params;

    // 构建查询条件
    const query = {
      wheres: [{ column: "isReturn", value: 1 }],
      orders: [{ column: "created_at", option: "desc" }],
      withs: {
        user: {
          query: {
            select: ["name"],
          },
        },
        cabinet: {
          query: {
            select: ["name"],
          },
        },
      },
    };

    // 处理过滤条件
    if (userID) {
      query.wheres.push({
        column: "operatorId",
        value: userID,
      });
    }
    if (cabinetId) {
      query.wheres.push({
        column: "cabinetID",
        value: Number(cabinetId),
      });
    }
    if (date && date.length === 2) {
      // 支持 YYYY-MM-DD 或 YYYY-MM-DD HH:mm:ss 格式
      const startTime = date[0].includes(' ') ? date[0] : `${date[0]} 00:00:00`;
      const endTime = date[1].includes(' ') ? date[1] : `${date[1]} 23:59:59`;
      query.wheres.push(
        { column: "openDoorTime", value: startTime, op: "gt" },
        { column: "openDoorTime", value: endTime, op: "lt" }
      );
    }
    if (recordOrderNumber) {
      query.wheres.push({
        column: "id",
        value: recordOrderNumber,
        op: "match",
      });
    }
    // 执行分页查询
    const { data, total } = Process(
      "models.hv3.log.take_and_return.Paginate",
      query,
      page,
      pagesize
    );

    // 转换字段格式
    const items = data.map((item) => ({
      ...item,
      isTake: item.isTake > 0 ? true : false,
      isReturn: item.isReturn > 0 ? true : false,
      takeNum: item.takedNum,
      returnNum: item.returnNum,
      cabinet: item.cabinet || { name: "" },
      user: item.user || { name: "" },
    }));

    return Process(
      "scripts.return.Success",
      {
        page: Number(page),
        pagesize: Number(pagesize),
        total,
        items,
      },
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "获取取用/归还单列表失败:" + e.message);

    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

/** 根据ID 获取归还详情
 * @param.ID {number} 取用/归还单ID
 * @param.type {string} 类型，取值为'take'或'return'
 * @returns
 */
function getReturnOrderDetail(ID, type) {
  if (!ID) {
    return Process(
      "scripts.return.Error",
      "请传入要查询的取用/归还单ID",
      400,
      "参数错误"
    );
  }
  if (type == "type") {
    return Process(
      "scripts.return.Error",
      null,
      400,
      "当前接口是归还查询，暂不支持查询取用详情"
    );
  }
  try {
    const details = Process("models.hv3.log.take_and_return_detail.Get", {
      wheres: [
        { column: "type", value: "return" },
        { column: "operationRecordId", value: ID },
      ],
      select: [
        "id",
        "rfid",
        "name",
        "code",
        "brand",
        "spec",
        "manufacturer",
        "unit",
        "batch",
        "number"
      ],
      limit: 10000,
    });

    let data = details || [];

    // 追加：补充每条归还明细的“来源术间名称”
    try {
      const detailIds = data.map((d) => d.id).filter((id) => id !== null && id !== undefined);
      if (detailIds.length > 0) {
        // 1. 查询与明细关联的库存流转记录（归还）
        const logSourceIds = detailIds.map((id) => `take_and_return_detail&${id}`);
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        const movements = [];
        for (let i = 0; i < logSourceIds.length; i += IN_BATCH_SIZE) {
          const chunk = logSourceIds.slice(i, i + IN_BATCH_SIZE);
          const part =
            Process("models.hv3.stock.stock_movement.Get", {
              wheres: [
                { column: "operation_type", value: "ReturnUnused" },
                { column: "log_source_id", value: chunk, op: "in" }
              ]
            }) || [];
          part.forEach((m) => movements.push(m));
        }
        const movementMap = {};
        movements.forEach((m) => {
          if (m.log_source_id && movementMap[m.log_source_id] == null) {
            movementMap[m.log_source_id] = m;
          }
        });

        // 2. 收集来源位置ID，批量查询地点名称
        const locationIds = Array.from(
          new Set(
            movements
              .map((m) => m.location_from_id)
              .filter((v) => v !== null && v !== undefined)
          )
        );
        const locationMap = {};
        if (locationIds.length > 0) {
          const idChunks = [];
          for (let i = 0; i < locationIds.length; i += IN_BATCH_SIZE) {
            idChunks.push(locationIds.slice(i, i + IN_BATCH_SIZE));
          }
          idChunks.forEach((chunk) => {
            const locations =
              Process("models.hv3.stock.locations.Get", {
                select: ["id", "name"],
                wheres: [{ column: "id", value: chunk, op: "in" }]
              }) || [];
            locations.forEach((loc) => {
              if (loc.id != null) {
                locationMap[loc.id] = loc.name;
              }
            });
          });
        }

        // 3. 为每条明细注入来源术间名称
        data = data.map((item) => {
          const key = `take_and_return_detail&${item.id}`;
          const mv = movementMap[key];
          const locId = mv && mv.location_from_id != null ? mv.location_from_id : null;
          const sourceOperatingRoomName = locId != null && locationMap[locId] ? locationMap[locId] : "";
          return {
            ...item,
            sourceOperatingRoomName
          };
        });
      }
    } catch (e) {
      log.Error("%v", "获取归还明细来源术间信息失败:" + e.message);
    }

    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取取用/归还单详情失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
// 新增公共分页处理函数
function paginateResults(dataArray, page, pagesize) {
  const start = (page - 1) * pagesize;
  const end = start + pagesize;
  return {
    page,
    pagesize,
    total: dataArray.length,
    items: dataArray.slice(start, end),
  };
}
