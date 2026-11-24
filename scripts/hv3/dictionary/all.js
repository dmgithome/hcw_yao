// 所有耗材字典信息相关操作

/**
 * 按子码列表确保字典数据存在：
 * - 先从本地字典查询已有记录；
 * - 对缺失的子码尝试通过 SPD 同步补齐；
 * - 最终返回 subCode -> 字典记录 的 Map。
 *
 * 说明：该函数仅做“按需补齐”，不会抛异常阻断主流程，
 * 调用方需自行处理未命中字典的场景。
 *
 * @param {string[]} codes
 * @returns {Map<string, any>}
 */
function ensureDictionaryByCodes(codes) {
  const result = new Map();
  try {
    if (!Array.isArray(codes) || codes.length === 0) {
      return result;
    }

    // 去重并过滤空值
    const uniqueCodes = Array.from(
      new Set(
        codes
          .filter((c) => c !== null && c !== undefined)
          .map((c) => String(c).trim())
          .filter((c) => c.length > 0)
      )
    );
    if (uniqueCodes.length === 0) {
      return result;
    }

    // 查询本地已有字典
    let existing = [];
    try {
      let IN_BATCH_SIZE = 50000;
      try {
        IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
      } catch (e) { IN_BATCH_SIZE = 900; }
      for (let i = 0; i < uniqueCodes.length; i += IN_BATCH_SIZE) {
        const chunk = uniqueCodes.slice(i, i + IN_BATCH_SIZE);
        const part =
          Process("models.hv3.dictionary.all.Get", {
            select: [
              "id",
              "subCode",
              "name",
              "specifiacation",
              "brand",
              "manufacturer",
              "unit",
              "salePrice",
              "dictionaryStatus",
            ],
            wheres: [{ column: "subCode", value: chunk, op: "in" }],
            limit: chunk.length,
          }) || [];
        part.forEach((row) => existing.push(row));
      }
    } catch (e) {
      log.Error("%v", "ensureDictionaryByCodes 查询本地字典失败:" + e.message);
      existing = [];
    }

    const existingMap = new Map();
    existing.forEach((d) => {
      if (d && d.subCode) {
        existingMap.set(d.subCode, d);
        result.set(d.subCode, d);
      }
    });

    const missingCodes = uniqueCodes.filter((c) => !existingMap.has(c));
    if (missingCodes.length === 0) {
      return result;
    }

    // 对缺失子码尝试通过 SPD 同步（增量方式）
    try {
      log.Info(
        "%v",
        "ensureDictionaryByCodes: 准备按需补齐子码字典，数量=" + missingCodes.length
      );
      try {
        // 这里复用现有的增量同步能力；若配置未启用会在内部记录日志
        syncGoodsFromSpd();
      } catch (e2) {
        log.Error(
          "%v",
          "ensureDictionaryByCodes 调用 syncGoodsFromSpd 失败:" + e2.message
        );
      }

      // 同步后再次查询缺失子码
      let refreshed = [];
      try {
        let IN_BATCH_SIZE = 50000;
        try {
          IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
        } catch (e) { IN_BATCH_SIZE = 900; }
        for (let i = 0; i < missingCodes.length; i += IN_BATCH_SIZE) {
          const chunk = missingCodes.slice(i, i + IN_BATCH_SIZE);
          const part =
            Process("models.hv3.dictionary.all.Get", {
              select: [
                "id",
                "subCode",
                "name",
                "specifiacation",
                "brand",
                "manufacturer",
                "unit",
                "salePrice",
                "dictionaryStatus",
              ],
              wheres: [{ column: "subCode", value: chunk, op: "in" }],
              limit: chunk.length,
            }) || [];
          part.forEach((row) => refreshed.push(row));
        }
      } catch (e3) {
        log.Error(
          "%v",
          "ensureDictionaryByCodes 同步后查询字典失败:" + e3.message
        );
        refreshed = [];
      }

      refreshed.forEach((d) => {
        if (d && d.subCode) {
          result.set(d.subCode, d);
        }
      });
    } catch (e) {
      log.Error("%v", "ensureDictionaryByCodes 同步缺失字典失败:" + e.message);
    }
  } catch (e) {
    log.Error("%v", "ensureDictionaryByCodes 执行异常:" + e.message);
  }
  return result;
}

function test() {
  syncGoodsFromSpd("2024-09-11");
  //syncGoodsFromSpd();
}
// 批量更新耗材字典参与盘点标记
function updateParticipateInventory(params) {
  try {
    const { subCodes, participateInventory } = params || {};
    if (!Array.isArray(subCodes) || subCodes.length === 0) {
      return Process("scripts.return.Error", null, 400, "参数错误：subCodes 不能为空");
    }
    // 默认参与盘点，仅当显式传入 false 时设置为 false
    const value = participateInventory === false ? false : true;
    let IN_BATCH_SIZE = 50000;
    try {
      IN_BATCH_SIZE = Process('scripts.hv3.utils.sqlite.getSafeInBatchSize', IN_BATCH_SIZE);
    } catch (e) { IN_BATCH_SIZE = 900; }
    let updatedTotal = 0;
    for (let i = 0; i < subCodes.length; i += IN_BATCH_SIZE) {
      const chunk = subCodes.slice(i, i + IN_BATCH_SIZE);
      const updated = Process(
        "models.hv3.dictionary.all.UpdateWhere",
        { wheres: [{ column: "subCode", value: chunk, op: "in" }] },
        { participateInventory: value }
      );
      if (typeof updated === "number") {
        updatedTotal += updated;
      }
    }
    return Process("scripts.return.Success", { updated: updatedTotal }, "更新参与盘点标记成功");
  } catch (e) {
    log.Error("%v", "更新参与盘点标记失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
// 同步更新spd 耗材字典信息,将spd 中的耗材信息同步到本地
function syncGoodsFromSpd(startDate = null) {
  log.Info("开始同步更新spd 耗材字典信息");
  console.log("开始同步更新spd 耗材字典信息,参数："+startDate);
  const [status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "耗材字典");
  console.warn("status", status);
  console.warn("url", url);
  if (!url) {
    return Process(
      "scripts.return.Error",
      null,
      404,
      "请求失败,请先配置spd服务器地址"
    );
  }
  try {
    if(!status){
      throw new Error("耗材字典地址未启用");
    }
    if (startDate) {
      //如果格式是 2024-09-11 这样，后添加00:00:00
      if (startDate.length === 10) {
        startDate += " 00:00:00";
      }
      const datePattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
      if (!datePattern.test(startDate)) {
        throw new Error(
          "startDate 参数格式错误，请使用 yyyy-MM-dd HH:mm:ss 格式,如:2024-09-11 00:00:00"
        );
      }
    }
    // 调用诺浦接口
    let response = getGoodsDictionaryMethod1(url, startDate);
    console.warn("response:::", response);
    const errorMsgList = [];
    if (response?.code && response.code === 200) {
      // 这里添加数据库更新逻辑（根据实际数据结构调整）
      const dbRecords = Process("models.hv3.dictionary.all.Get", {
        select: ["id", "subCode", "dictionaryStatus"],
        limit: 100000,
      });
  
      // 构建数据库子编码映射
      const dbSubCodes = new Map(dbRecords.map((r) => [r.subCode, r]));
      // 过滤商品字典中的重复的子编码
      const seenSubCodes = new Set();
      const uniqueItems = response.data.filter((item) => {
        if (seenSubCodes.has(item.subCode)) {
          return false;
        }
        item.id = null;
        seenSubCodes.add(item.subCode);
        return true;
      });
      // 处理接口返回数据
      uniqueItems.forEach((item) => {
        // 根据subCode查找现有记录
        const existing = dbSubCodes.has(item.subCode);
        // 添加空值处理和类型转换
        const updateData = {
          ...item,
          dictionaryStatus: "enable",
        };
        //console.log(updateData);
        // 如果存在，更新记录；如果不存在，添加新记录
        if (existing) {
          const dbid = dbSubCodes.get(item.subCode).id;
          console.log(`更新记录 ID:${dbid} 子编码:${item.subCode}`);
          updateData.id = dbid;
          Process("models.hv3.dictionary.all.save", { ...updateData });
          dbSubCodes.delete(item.subCode); // 移除已处理记录
        } else {
          console.log(`添加记录 子编码:${item.subCode}`);
  
          try {
            updateData.id = null;
            Process("models.hv3.dictionary.all.Create", updateData);
          } catch (e) {
            errorMsgList.push({ subCode: item.subCode, errorMsg: e.message });
            log.Error("%v", "新增一条同步数据失败:" + item.subCode);
          }
        }
      });
  
      // 处理数据库中未返回的数据（认为是停用）
      dbSubCodes.forEach((value, subCode) => {
        // 添加空值检查
        if (value) {
          Process("models.hv3.dictionary.all.Update", value.id, {
            dictionaryStatus: "stop",
          });
        } else {
          log.Error("未找到对应记录 subCode:%s", subCode);
        }
      });
  
      return Process(
        "scripts.return.Success",
        "更新所有耗材字典信息成功",
        "请求成功"
      );
    } else {
      // 记录错误日志
      log.Error(
        "%v",
        "spd 同步更新耗材字典信息接口返回错误信息:" + response.resultMsg
      );
  
      // 保存到异常记录表
      let writeLogRs = Process("scripts.hv3.log.error.addErrorLog", {
        reason:
          "spd 同步更新耗材字典信息接口返回错误信息:" + response.resultMsg,
        type: "spdException",
        status: response.resultCode,
        position: "spd 同步更新耗材字典信息接口",
      });
      return Process(
        "scripts.return.Error",
        null,
        response.resultCode,
        "spd 同步更新耗材字典信息接口返回错误信息:" + response.resultMsg
      );
    }
  } catch (e) {
    console.log("更新所有耗材字典信息方法调用异常:", e.message);
    log.Error("%v", "更新所有耗材字典信息方法调用异常:" + e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}

function getGoodsDictionaryMethod2(url, startDate) {
  let params={};
  if(startDate){
    params={ 
      beginDate:startDate
     };
  }
  console.log("beginDate",params);
  const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params,url);
  return response;

}
function getGoodsDictionaryMethod1(url, startDate) {
  if (startDate) {
    url = `${url}?startDate=${startDate}`;
  }
  const response = Process("http.get", url);
  if(response.code==200){
    return {
      code:200,
      data: response.data.resultOBJ||[],
      message: response.data.resultMsg,
    }
  }else{
    throw new Error(response.data.resultMsg);
  }
}



/**
 * 获取本地字典信息
 * @param {*} params
 * @returns
 */
function getLocalSpdInfo(params) {
  try {
    let { code, name, spec, type, brand, page, pagesize, manufacturer } = params;
    // 构建查询条件
    let where = [];
    if (code) {
      where.push({
        column: "subCode",
        value: code,
        op: "match",
      });
    }
    if (name) {
      where.push({
        column: "name",
        value: name,
        op: "match",
      });
    }
    if (spec) {
      where.push({
        column: "specifiacation",
        value: spec,
        op: "match",
      });
    }
    if (type) {
      where.push({
        column: "dictionaryStatus",
        value: type,
      });
    }
    if (brand) {
      where.push({
        column: "brand",
        value: brand,
        op: "match",
      });
    }
    if (manufacturer) {
      where.push({
        column: "manufacturer",
        value: manufacturer,
        op: "match",
      });
    }
    let result = Process(
      "models.hv3.dictionary.all.Paginate",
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
        wheres: where,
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
      "请求成功"
    );
  } catch (error) {
    log.Error("%v", "获取本地字典信息方法调用异常:" + error.message);
    return Process("scripts.return.Error", null, 404, `异常:${error.message}`);
  }
}

// 清空所有耗材字典信息
function clearAllSpdInfo() {
  try {
    Process("models.hv3.dictionary.all.Destroywhere", {});
    return Process(
      "scripts.return.Success",
      "清空所有耗材字典信息成功",
      "请求成功"
    );
  } catch (error) {
    log.Error("%v", "清空所有耗材字典信息方法调用异常:" + error.message);
    return Process("scripts.return.Error", null, 404, `异常:${error.message}`);
  }
}

//mock 数据
function mockSpdInfo() {
  let data = {
    code: 200,
    data: {
      count: null,
      id: null,
      resultCode: 200,
      resultDate: "2025-05-16 16:31:33",
      resultMsg: null,
      resultOBJ: [
        {
          abbreviation: "诊断试剂演示商品",
          annualActualUsage: 217,
          annualUsage: 0,
          biddingPrice: "0.00000",
          brand: "",
          businesssSpecification: "TEST-1",
          cgId: null,
          chargeClass: 3,
          chargeClassString: "单品计费类",
          chargeModeName: "是",
          children: null,
          cityBiddingCode: "",
          classTypeString: "医疗器械",
          cloudCode: null,
          comment: "",
          curingDayString: "c90天一养护",
          dsEpCode: "GY000001",
          dsEpId: null,
          dsEpName: null,
          erpCode: "",
          errorMsg: "此商品未与HIS关联",
          errorMsgForExpired: null,
          expired: false,
          glsxCode: null,
          glsxId: null,
          glsxName: null,
          halfYearActualUsage: 300,
          halfYearUsage: 0,
          haltSaleDay: "近180天停售",
          haltSaleDayNum: 180,
          hisName: null,
          hisPrice: null,
          hisSpec: null,
          hisStateString: "未关联",
          hospId: 1,
          hospitalCategory: null,
          id: 1,
          isImplants: null,
          isImport: null,
          isPackage: null,
          licenseNumber: "1",
          mainClass: "Ⅲ类医疗器械",
          mainCode: "00001",
          manufacturer: "天津华燕康源科技有限公司",
          material: "",
          medicalInsuranceCode: "",
          medicalInsuranceTypeCode: "",
          mfAbroadName: "",
          mfEpCode: "SC000001",
          mfEpId: null,
          name: "诊断试剂演示商品",
          nationalMedicalInsuranceCode: "诊断试剂演示商品",
          num: null,
          oneMonthUsage: 0,
          paymentName: "用后结算（消耗记账）",
          pinyin: "zdsjyssp",
          planNum: null,
          procPkgSpec: "20个/箱",
          procPkgUnit: "箱",
          procPkgUnitNum: 20,
          provinceBiddingCode: "",
          purchasePrice: "0.00000",
          quarterlyActualUsage: 0,
          quarterlyUsage: 0,
          relatedHis: false,
          remark: null,
          safetyStock: 0,
          salePrice: "100.00000",
          sellPkgSpec: "10个/盒",
          sellPkgUnit: "盒",
          sellPkgUnitNum: 10,
          spHisCode: null,
          specifiacation: "TEST-1",
          sphCode: "JM2024052100001",
          sphOnlineProcurementCode: "",
          spmId: 1,
          spmrId: 1,
          spmrNum: "国械注准20240501",
          sprAbbreviation: "",
          sprEpCode: "GY000001",
          sprEpId: null,
          sprName: "天津华燕医疗科技有限公司",
          spsEdcn: "",
          spsEnCode: "",
          spsHospName: "",
          spsHospSpec: "",
          spsId: 1,
          spsIsVbp: 0,
          spsIsVbpString: "否",
          spsOnlineProcurementName: "",
          spsOnlineProcurementSpec: "",
          spsProdectDescaription: "诊断试剂演示商品",
          spsProductionLicense: "1",
          spsRemark: "",
          spsState: 0,
          spsStopPurchase: 0,
          spsStorageAmbient: "冷藏（2~8℃）",
          spsrRegistrant: "董孟",
          standard: "",
          stateName: null,
          stockNum: 0,
          stopPurchase: null,
          stopSale: null,
          storageAmbient: "冷藏（2~8℃）",
          subClass: "Ⅲ类-22临床检验器械",
          subCode: "00001-0001",
          supplier: "天津华燕医疗科技有限公司",
          suppliesCloudCode: null,
          threeMonthUsage: 0,
          typeString: "检验试剂",
          udiCode: "114114114114",
          unit: "个",
        },
        {
          abbreviation: "高值耗材演示商品",
          annualActualUsage: 317,
          annualUsage: 0,
          biddingPrice: "0.00000",
          brand: "高值耗材演示商品",
          businesssSpecification: "TEST-2",
          cgId: null,
          chargeClass: null,
          chargeClassString: null,
          chargeModeName: "是",
          children: null,
          cityBiddingCode: "",
          classTypeString: "医疗器械",
          cloudCode: null,
          comment: "",
          curingDayString: "c90天一养护",
          dsEpCode: "PS000001",
          dsEpId: null,
          dsEpName: null,
          erpCode: "",
          errorMsg: "此商品未与HIS关联",
          errorMsgForExpired: null,
          expired: false,
          glsxCode: null,
          glsxId: null,
          glsxName: null,
          halfYearActualUsage: 500,
          halfYearUsage: 0,
          haltSaleDay: "近180天停售",
          haltSaleDayNum: 180,
          hisName: null,
          hisPrice: null,
          hisSpec: null,
          hisStateString: "未关联",
          hospId: 2,
          hospitalCategory: null,
          id: 2,
          isImplants: null,
          isImport: null,
          isPackage: null,
          licenseNumber: "1",
          mainClass: "Ⅲ类医疗器械",
          mainCode: "00002",
          manufacturer: "天津华燕康源科技有限公司",
          material: "",
          medicalInsuranceCode: "",
          medicalInsuranceTypeCode: "",
          mfAbroadName: "",
          mfEpCode: "SC000001",
          mfEpId: null,
          name: "高值耗材演示商品",
          nationalMedicalInsuranceCode: "高值耗材演示商品",
          num: null,
          oneMonthUsage: 0,
          paymentName: "用后结算（消耗记账）",
          pinyin: "gzhcyssp",
          planNum: null,
          procPkgSpec: "20个/箱",
          procPkgUnit: "箱",
          procPkgUnitNum: 20,
          provinceBiddingCode: "",
          purchasePrice: "0.00000",
          quarterlyActualUsage: 0,
          quarterlyUsage: 0,
          relatedHis: false,
          remark: null,
          safetyStock: 0,
          salePrice: "200.00000",
          sellPkgSpec: "10个/盒",
          sellPkgUnit: "盒",
          sellPkgUnitNum: 10,
          spHisCode: null,
          specifiacation: "TEST-2",
          sphCode: "JM2024052100002",
          sphOnlineProcurementCode: "",
          spmId: 2,
          spmrId: 2,
          spmrNum: "国械注进2024040101",
          sprAbbreviation: "",
          sprEpCode: "GY000001",
          sprEpId: null,
          sprName: "天津华燕医疗科技有限公司",
          spsEdcn: "",
          spsEnCode: "",
          spsHospName: "",
          spsHospSpec: "",
          spsId: 2,
          spsIsVbp: 0,
          spsIsVbpString: "否",
          spsOnlineProcurementName: "",
          spsOnlineProcurementSpec: "",
          spsProdectDescaription: "高值耗材演示商品",
          spsProductionLicense: "1",
          spsRemark: "",
          spsState: 0,
          spsStopPurchase: 0,
          spsStorageAmbient: "恒温（15~25℃）",
          spsrRegistrant: "董孟",
          standard: "",
          stateName: null,
          stockNum: 0,
          stopPurchase: null,
          stopSale: null,
          storageAmbient: "恒温（15~25℃）",
          subClass: "Ⅲ类-6803神经外科手术器械",
          subCode: "00002-0001",
          supplier: "天津华燕医疗科技有限公司",
          suppliesCloudCode: null,
          threeMonthUsage: 0,
          typeString: "高值",
          udiCode: "115115115115",
          unit: "个",
        },
        {
          abbreviation: "普通耗材演示耗材",
          annualActualUsage: 0,
          annualUsage: 0,
          biddingPrice: "0.00000",
          brand: "777777",
          businesssSpecification: "",
          cgId: null,
          chargeClass: null,
          chargeClassString: null,
          chargeModeName: "否",
          children: null,
          cityBiddingCode: "",
          classTypeString: "医疗器械",
          cloudCode: null,
          comment: "",
          curingDayString: "c90天一养护",
          dsEpCode: "GY000001",
          dsEpId: null,
          dsEpName: null,
          erpCode: "",
          errorMsg: "此商品未与HIS关联",
          errorMsgForExpired: null,
          expired: false,
          glsxCode: null,
          glsxId: null,
          glsxName: null,
          halfYearActualUsage: 0,
          halfYearUsage: 0,
          haltSaleDay: "近180天停售",
          haltSaleDayNum: 180,
          hisName: null,
          hisPrice: null,
          hisSpec: null,
          hisStateString: "未关联",
          hospId: 6,
          hospitalCategory: null,
          id: 6,
          isImplants: null,
          isImport: null,
          isPackage: null,
          licenseNumber: "1",
          mainClass: "Ⅱ类医疗器械",
          mainCode: "00003",
          manufacturer: "天津华燕康源科技有限公司",
          material: "",
          medicalInsuranceCode: "",
          medicalInsuranceTypeCode: "",
          mfAbroadName: "",
          mfEpCode: "SC000001",
          mfEpId: null,
          name: "普通低值耗材",
          nationalMedicalInsuranceCode: "普通耗材演示耗材",
          num: null,
          oneMonthUsage: 0,
          paymentName: "进院结算（入一级库记账）",
          pinyin: "pthcyshc",
          planNum: null,
          procPkgSpec: "12个/条",
          procPkgUnit: "条",
          procPkgUnitNum: 12,
          provinceBiddingCode: "",
          purchasePrice: "0.00000",
          quarterlyActualUsage: 0,
          quarterlyUsage: 0,
          relatedHis: false,
          remark: null,
          safetyStock: 0,
          salePrice: "23.00000",
          sellPkgSpec: "6个/盒",
          sellPkgUnit: "盒",
          sellPkgUnitNum: 6,
          spHisCode: null,
          specifiacation: "GH-1",
          sphCode: "JM2024053000001",
          sphOnlineProcurementCode: "",
          spmId: 5,
          spmrId: 8,
          spmrNum: "国械注准202405180001",
          sprAbbreviation: "",
          sprEpCode: "GY000001",
          sprEpId: null,
          sprName: "天津华燕医疗科技有限公司",
          spsEdcn: "",
          spsEnCode: "",
          spsHospName: "",
          spsHospSpec: "",
          spsId: 8,
          spsIsVbp: 0,
          spsIsVbpString: "否",
          spsOnlineProcurementName: "",
          spsOnlineProcurementSpec: "",
          spsProdectDescaription: "普通耗材演示耗材",
          spsProductionLicense: "1",
          spsRemark: "",
          spsState: 0,
          spsStopPurchase: 0,
          spsStorageAmbient: "恒温（15~25℃）",
          spsrRegistrant: "康源",
          standard: "",
          stateName: null,
          stockNum: 0,
          stopPurchase: null,
          stopSale: null,
          storageAmbient: "恒温（15~25℃）",
          subClass: "Ⅱ类-6801基础外科手术器械",
          subCode: "00003-0001",
          supplier: "天津华燕医疗科技有限公司",
          suppliesCloudCode: null,
          threeMonthUsage: 0,
          typeString: "低值",
          udiCode: "",
          unit: "个",
        },
      ],
      resultSuccess: true,
      totalNum: null,
      totalPrice: null,
    },
    headers: {
      Connection: ["keep-alive"],
      "Content-Length": ["7863"],
      "Content-Type": ["application/json;charset=UTF-8"],
      Date: ["Fri, 16 May 2025 08:31:33 GMT"],
      Server: ["nginx/1.17.0"],
    },
    message: "",
    status: 200,
  };
  return data;
}

// 异常测试
function testException() {
  return {
    count: null,
    id: null,
    resultCode: 500,
    resultDate: "2025-05-16 13:49:11",
    resultMsg: "测试样例：spd 连接失败",
    resultSuccess: true,
    totalNum: null,
    totalPrice: null,
    resultOBJ: [],
  };
}

// 跨脚本传递普通数组，保留子码与字典项的对应关系。
function lookupEntries(codes) {
  return Array.from(ensureDictionaryByCodes(codes).entries());
}
