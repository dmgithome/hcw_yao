// 所有耗材字典信息相关操作

// 入库只查本地字典。缺码按本批 RFID 查 SPD，不在请求内同步整个字典。
function ensureDictionaryByCodes(codes) {
  const result = new Map();
  if (!Array.isArray(codes)) return result;
  const unique = Array.from(new Set(codes.map(c => String(c ?? "").trim()).filter(Boolean)));
  const batch = 400;
  for (let at=0; at<unique.length; at+=batch) {
    const chunk = unique.slice(at,at+batch);
    const rows = Process("models.hv3.dictionary.all.Get", {
      select:["id","spsId","subCode","name","specifiacation","brand","manufacturer","unit","salePrice","dictionaryStatus"],
      wheres:[{column:"subCode",value:chunk,op:"in"}],
      limit:chunk.length+1
    });
    if (!Array.isArray(rows)) throw new Error("本地字典查询失败");
    for (const row of rows) {
      if (result.has(row.subCode)) throw new Error("字典编码重复");
      result.set(row.subCode,row);
    }
  }
  if (result.size<unique.length) log.Info("%v","本批未命中字典子码数="+(unique.length-result.size));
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
function syncGoodsFromSpd(startDate = null, mode = "") {
  if (mode && !["missing","previewMissing","tolerant"].includes(mode))
    return Process("scripts.return.Error",null,400,"字典同步模式无效");
  let lock;
  try {
    const [enabled,url]=Process("scripts.hv3.interface.getSpdUrlByName", "耗材字典");
    if(!enabled || !url) return Process("scripts.return.Error",null,503,"耗材字典未配置或未启用");
    if(startDate) {
      if(startDate.length===10) startDate+=" 00:00:00";
      const d=new Date(startDate.replace(" ","T")+"Z");
      if(!Number.isFinite(d.getTime()) || d.toISOString().slice(0,19).replace("T"," ")!==startDate)
        return Process("scripts.return.Error",null,400,"字典增量时间格式错误");
    }
    lock=Process("scripts.hv3.spd.utils.claimJob","dictionary");
    if(!lock) return Process("scripts.return.Error",null,409,"字典同步正在运行");
    const response=getGoodsDictionaryMethod1(url, startDate);
    if(!response || response.code!==200 || !Array.isArray(response.data))
      return Process("scripts.return.Error",null,503,"SPD字典返回异常，保留原字典");
    if(!response.data.length) {
      if(startDate) {
        return Process("scripts.return.Success",{read:0,unique:0,duplicates:0,inserted:0,updated:0,unchanged:0,conflicts:0,failed:0,issues:[],absent:[]},"字典无变化");
      }
      return Process("scripts.return.Error",null,503,"SPD全量字典为空，保留原字典");
    }
    if(!Process("scripts.hv3.spd.utils.ownsJob",lock)) throw new Error("同步已失效");
    return mergeGoods(response.data,!startDate,mode);
  } catch(e) {
    log.Error("%v","字典同步失败 "+e.message);
    return Process("scripts.return.Error",null,503,"SPD 字典未完成同步：" + (e.message || "未知错误"));
  } finally {
    if(lock) Process("scripts.hv3.spd.utils.finishJob",lock,false);
  }
}

function invalidGoods(row,prev) {
  for(const field of ["name","subCode","specifiacation","manufacturer","unit","sellPkgSpec"]) {
    if(!String(row[field]||"").trim() &&
       (!prev || prev[field]!==row[field] || field==="unit" || field==="manufacturer"))
      return "缺少 "+field;
  }
  for(const field of ["spsId","spmId","sellPkgUnitNum"]) {
    const raw=String(row[field]??"").trim();
    const num=Number(raw);
    if(!/^\d+(\.0+)?$/.test(raw) || !Number.isSafeInteger(num) || num<1)
      return "无效 "+field;
    row[field]=num;
  }
  for(const field of ["biddingPrice","salePrice"]) {
    const v=row[field];
    if(v!=null && (v==="" || !Number.isFinite(Number(v)) || Number(v)<0)) return "无效 "+field;
  }
  return "";
}

// 只有显式选择补缺或 tolerant 定时同步模式才跳过个别异常编码，严格模式仍按整批校验。
function mergeGoods(items,full,mode) {
  const onlyNew=mode==="missing" || mode==="previewMissing";
  const skipInvalid=onlyNew || mode==="tolerant";
  const db=new Query("default");
  const result={read:items.length,unique:0,duplicates:0,inserted:0,updated:0,unchanged:0,
    conflicts:0,failed:0,issues:[],absent:[]};
  const issue=(subCode,reason)=>{ result.failed++;result.issues.push({subCode,reason}); };
  const fields=db.Get({sql:{stmt:"SELECT name FROM pragma_table_info('AllConsumablesDictionary') "+
    "WHERE name NOT IN ('id','created_at','updated_at','deleted_at','__restore_data','participateInventory','dictionaryStatus') ORDER BY cid"}})
    .map(r=>r.name);
  if(!fields.length || fields.some(k=>!/^[A-Za-z_][A-Za-z_0-9]*$/.test(k))) throw new Error("字典结构异常");
  const snapshot=db.Get({sql:{stmt:"SELECT * FROM AllConsumablesDictionary ORDER BY id"}});
  const local=new Map(), ambiguous=new Set(), seen=new Map(), changes=[];
  for(const row of snapshot) {
    const code=String(row.subCode);
    if(local.has(code) || row.deleted_at) ambiguous.add(code);
    local.set(code,row);
  }
  const owners=new Map(), collisions=new Set();
  if(onlyNew) for(const row of snapshot.concat(items)) {
    const id=Number(row?.spsId), code=String(row?.subCode||"").trim();
    if(!Number.isSafeInteger(id) || id<1 || !code) continue;
    if(owners.has(id) && owners.get(id)!==code) collisions.add(id);
    owners.set(id,code);
  }
  for(const raw of items) {
    const code=typeof raw?.subCode==="string" ? raw.subCode.trim() : "";
    if(!code){issue(code,"缺少子码");continue;}
    const invalidType=["name","brand","specifiacation","manufacturer","unit","sellPkgSpec","sellPkgUnit"]
      .find(k=>raw[k]!=null && typeof raw[k]!=="string");
    if(invalidType) {issue(code,"无效 "+invalidType);continue;}
    const old=local.get(code);
    const row={brand:"",sellPkgUnit:""};
    for(const key of fields) {
      if(old && old[key]!=null) row[key]=old[key];
      const v=typeof raw[key]==="string"?raw[key].trim():raw[key];
      if(v==null || ((key==="brand" || key==="sellPkgUnit") && v==="")) continue;
      row[key]=typeof v==="object"?JSON.stringify(v):v;
    }
    row.subCode=code;
    const signature=JSON.stringify(row);
    if(seen.has(code)) {
      result.duplicates++;
      if(seen.get(code)!==signature){result.conflicts++;issue(code,"同码内容冲突");}
      continue;
    }
    seen.set(code,signature);
    if(ambiguous.has(code)){result.conflicts++;issue(code,"本地重复或已删除");continue;}
    if(onlyNew && old) {result.unchanged++;continue;}
    if(onlyNew && collisions.has(Number(row.spsId))) {
      result.conflicts++;issue(code,"同一 spsId 对应多个子码");continue;
    }
    const reason=invalidGoods(row,old);
    if(reason){issue(code,reason);continue;}
    if(old && fields.every(k=>String(row[k]??"")===String(old[k]??""))) {
      result.unchanged++;continue;
    }
    row.id=old?old.id:null;
    if(row.isImport==null) row.isImport=0;
    changes.push(row);
  }
  result.unique=seen.size;
  if(full && !onlyNew) for(const r of snapshot) {
    if(!r.deleted_at && r.dictionaryStatus==="enable" && !seen.has(String(r.subCode))) result.absent.push(r.subCode);
  }
  if(skipInvalid) {
    const held=new Set(result.issues.map(i=>i.subCode));
    for(let i=changes.length-1;i>=0;i--) if(held.has(changes[i].subCode)) changes.splice(i,1);
    if(onlyNew) {
      result.plannedCodes=changes.map(r=>r.subCode);
      if(mode==="previewMissing")
        return Process("scripts.return.Success",result,"仅预览缺码，未写入字典");
    }
  }
  if(result.failed && !skipInvalid) return {status:409,message:"字典含缺项或冲突，整批未写入，请核对差异清单",data:result};
  if(result.failed && !changes.length) {
    if(mode==="tolerant") {
      log.Warn("%v","字典同步合规项无变化，跳过异常编码 "+result.failed+" 条: "+JSON.stringify(result.issues.slice(0,10)));
      return {status:207,message:"合规字典无变化，已跳过 "+result.failed+" 条异常编码",data:result};
    }
    return {status:409,message:"没有可安全新增的编码，请核对差异清单",data:result};
  }
  if(!changes.length) return Process("scripts.return.Success",result,"字典无变化");
  // A single SQLite statement is atomic. Abort via the NOT NULL subCode
  // constraint on a stale match. Local flags and created_at stay untouched.
  const values=fields.map(k=>k==="subCode"?
    "CASE WHEN (SELECT bad FROM guard)=0 THEN json_extract(j.value,'$.subCode') END":
    "json_extract(j.value,'$."+k+"')");
  const updates=fields.map(k=>k+"=excluded."+k);
  const stamp=Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  const stmt="WITH incoming AS MATERIALIZED (SELECT value FROM json_each(?)), "+
    "guard AS MATERIALIZED (SELECT count(*) AS bad FROM incoming j LEFT JOIN AllConsumablesDictionary d "+
    "ON d.subCode=json_extract(j.value,'$.subCode') WHERE d.id IS NOT json_extract(j.value,'$.id') OR d.deleted_at IS NOT NULL) "+
    "INSERT OR ABORT INTO AllConsumablesDictionary(id,"+fields.join(",")+",created_at,updated_at) "+
    "SELECT json_extract(j.value,'$.id'),"+values.join(",")+",?,? FROM incoming j WHERE 1 "+
    "ON CONFLICT(id) DO UPDATE SET "+updates.join(",")+",updated_at=excluded.updated_at";
  try {
    db.Run({sql:{stmt,args:[JSON.stringify(changes),stamp,stamp]}});
  } catch(e) {
    result.failed=changes.length;
    log.Error("%v","字典整批回滚 "+e.message);
    return {status:503,message:"字典已变化或保存失败，整批回滚",data:result};
  }
  result.inserted=changes.filter(r=>!r.id).length;
  result.updated=changes.length-result.inserted;
  if(result.failed) {
    log.Warn("%v","字典同步已写入(新增="+result.inserted+",更新="+result.updated+")，跳过异常编码 "+result.failed+" 条: "+JSON.stringify(result.issues.slice(0,10)));
    return {status:207,message:"已同步合规编码（新增 "+result.inserted+"、更新 "+result.updated+"），跳过 "+result.failed+" 条异常编码",data:result};
  }
  return Process("scripts.return.Success",result,"耗材字典同步成功");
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
    url = `${url}?startDate=${encodeURIComponent(startDate)}`;
  }
  const response = Process("http.get", url);
  if(response.code===200 && response.data && response.data.resultSuccess!==false && response.data.success!==false && !(Number(response.data.resultCode)>=400) && !(Number(response.data.code)>=400) && !(Number(response.data.status)>=400)){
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

// 入库通过院内码实时查到 SPD 信息但本地字典缺码时，自动创建本地字典记录并返回合法本地主键。
// 次要字段（如 spmId、包装规格等）留占位值，由后端定时增量/全量同步后续自动补齐。
function ensureSpdFallbackEntries(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const byCode = new Map();
  for (const raw of items) {
    const code = String(raw?.code || raw?.subCode || "").trim();
    if (!code) throw new Error("自动建档失败：缺少耗材子码");
    const name = String(raw?.name || "").trim() || code;
    const spec = String(raw?.spec || raw?.specifiacation || "").trim();
    const unit = String(raw?.unit || "").trim();
    const manufacturer = String(raw?.manufacturer || "").trim();
    const brand = String(raw?.brand || "").trim();
    if (!manufacturer || !unit) {
      throw new Error("自动建档失败：子码 " + code + " 缺少厂家或单位");
    }
    const spsNum = Number(raw?.spsId);
    const spsId = Number.isSafeInteger(spsNum) && spsNum > 0 ? spsNum : 0;
    const spmNum = Number(raw?.spmId);
    const spmId = Number.isSafeInteger(spmNum) && spmNum > 0 ? spmNum : 0;
    const sellPkgNum = Number(raw?.sellPkgUnitNum);
    const sellPkgUnitNum = Number.isSafeInteger(sellPkgNum) && sellPkgNum > 0 ? sellPkgNum : 1;
    const priceRaw = raw?.price != null && String(raw.price).trim() !== "" ? Number(raw.price) : null;
    const price = priceRaw != null && Number.isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : null;
    const entry = {
      subCode: code,
      spsId,
      spmId,
      name,
      specifiacation: spec,
      brand,
      manufacturer,
      unit,
      sellPkgSpec: String(raw?.sellPkgSpec || "").trim(),
      sellPkgUnit: String(raw?.sellPkgUnit || unit).trim(),
      sellPkgUnitNum,
      salePrice: price,
      biddingPrice: price,
      isImport: 0,
      dictionaryStatus: "enable",
      participateInventory: 1,
    };
    const prev = byCode.get(code);
    if (prev) {
      if (prev.manufacturer !== entry.manufacturer || prev.unit !== entry.unit ||
          (prev.specifiacation && entry.specifiacation && prev.specifiacation !== entry.specifiacation)) {
        throw new Error("自动建档失败：同批内子码 " + code + " 的 SPD 属性不一致");
      }
      if (!prev.spsId && entry.spsId) prev.spsId = entry.spsId;
      if (!prev.brand && entry.brand) prev.brand = entry.brand;
      continue;
    }
    byCode.set(code, entry);
  }
  const codes = Array.from(byCode.keys());
  const db = new Query("default");
  const existing = db.Get({
    sql: {
      stmt: "SELECT id, subCode, deleted_at FROM AllConsumablesDictionary WHERE subCode IN (SELECT value FROM json_each(?)) ORDER BY id",
      args: [JSON.stringify(codes)],
    },
  });
  const result = new Map();
  const toInsert = [];
  const existingByCode = new Map();
  for (const row of existing) {
    const c = String(row.subCode);
    if (row.deleted_at) {
      throw new Error("子码 " + c + " 在本地字典中已删除，请先在后台恢复后再入库");
    }
    if (existingByCode.has(c)) {
      throw new Error("本地字典存在重复子码 " + c + "，请先清理");
    }
    existingByCode.set(c, Number(row.id));
  }
  for (const [code, entry] of byCode.entries()) {
    if (existingByCode.has(code)) {
      result.set(code, existingByCode.get(code));
    } else {
      toInsert.push(entry);
    }
  }
  if (toInsert.length > 0) {
    const stamp = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const stmt =
      "INSERT OR IGNORE INTO AllConsumablesDictionary" +
      "(spsId,spmId,name,subCode,specifiacation,brand,manufacturer,unit,sellPkgSpec,sellPkgUnit,sellPkgUnitNum,salePrice,biddingPrice,isImport,dictionaryStatus,participateInventory,created_at,updated_at) " +
      "SELECT json_extract(j.value,'$.spsId'),json_extract(j.value,'$.spmId'),json_extract(j.value,'$.name'),json_extract(j.value,'$.subCode')," +
      "json_extract(j.value,'$.specifiacation'),json_extract(j.value,'$.brand'),json_extract(j.value,'$.manufacturer'),json_extract(j.value,'$.unit')," +
      "json_extract(j.value,'$.sellPkgSpec'),json_extract(j.value,'$.sellPkgUnit'),json_extract(j.value,'$.sellPkgUnitNum')," +
      "json_extract(j.value,'$.salePrice'),json_extract(j.value,'$.biddingPrice'),json_extract(j.value,'$.isImport')," +
      "json_extract(j.value,'$.dictionaryStatus'),json_extract(j.value,'$.participateInventory'),?,? FROM json_each(?) j";
    db.Run({ sql: { stmt, args: [stamp, stamp, JSON.stringify(toInsert)] } });
    const insertedCodes = toInsert.map((x) => x.subCode);
    const rows = db.Get({
      sql: {
        stmt: "SELECT id, subCode FROM AllConsumablesDictionary WHERE deleted_at IS NULL AND subCode IN (SELECT value FROM json_each(?)) ORDER BY id",
        args: [JSON.stringify(insertedCodes)],
      },
    });
    for (const r of rows) {
      result.set(String(r.subCode), Number(r.id));
    }
    log.Info("%v", "入库实时查SPD自动建档本地字典成功，子码=" + insertedCodes.join(","));
  }
  for (const code of codes) {
    const id = result.get(code);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new Error("自动建档后未能获取子码 " + code + " 的本地字典ID");
    }
  }
  return Array.from(result.entries());
}
