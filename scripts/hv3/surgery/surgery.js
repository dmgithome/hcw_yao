

// 从spd 获取手术与患者列表
function getSurgeryAndPatientListFromSpd() {
  try {
    // 获取手术与患者列表接口的URL和配置
    const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "获取手术与患者信息列表");

    if (!status) {
      throw new Error("未配置手术与患者信息列表接口");

    }

    // 获取sdCode
    let sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
    if (!sdCode) {
      throw new Error("未配置sdCode");
    }

    // 构造请求参数
    let params = {
      sdCode: sdCode,
      // 可以根据实际需求添加其他参数
      // 例如: date: new Date().toISOString().split('T')[0] // 获取今天的日期
    };

    if (spdtype === 1) {
      // 第三方接口处理
    //   SpdhttpPost2(params, url);
      let rs = Process("scripts.hv3.spd.spd.SpdhttpPost2", params,url);
      return Process("scripts.return.Success", rs.data, "请求成功");
    }

    return Process("scripts.return.Error", null, 404, `获取手术与患者列表异常:不支持当前从spd获取手术与患者列表，请检查系统配置是否正确`);
  } catch (e) {
    console.log("获取手术与患者列表失败:", e.message);
    return Process("scripts.return.Error", null, 404, `异常: ${e.message}`);
  }
}