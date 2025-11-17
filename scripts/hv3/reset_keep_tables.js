/**
 * 出厂重置（保留关键表版本）
 *
 * 目标：在不动以下 6 张表数据的前提下，清空 HV3 业务相关表数据：
 *   - locations
 *   - NfcCardRecognitionData
 *   - admin_user
 *   - cabinet
 *   - SmartCabinetBinding
 *   - systemSetting
 *
 * 使用方式：
 *   yao run scripts.hv3.reset_keep_tables.resetKeepCoreTables
 */
function resetKeepCoreTables() {
  // 需要清空数据的 HV3 模型列表（注意：不包含需要保留数据的 6 张表）
  const destroyModels = [
    // 消耗与库存流转
    "hv3.consumption.consumption",
    "hv3.stock.inventory",
    "hv3.stock.inventory_archive",
    "hv3.stock.pending_inbound_order",
    "hv3.stock.return_order",
    "hv3.stock.stock_movement",

    // 字典
    "hv3.dictionary.all",
    "hv3.dictionary.location",

    // 生物识别数据（人脸、静脉）
    "hv3.face.detect",
    "hv3.vein.vein",

    // 日志类
    "hv3.log.apply_detail",
    "hv3.log.apply_order",
    "hv3.log.consumable_log",
    "hv3.log.error",
    "hv3.log.inbound_and_return_detail",
    "hv3.log.inbound_and_return_order",
    "hv3.log.InventoryAbnormalRecord",
    "hv3.log.take_and_return_detail",
    "hv3.log.take_and_return",
    "hv3.log.TakeConfirm",
    "hv3.log.loginlog",

    // 设置（保留 systemSetting，本处只清空其它设置模型）
    "hv3.setting.auto_apply",
    "hv3.setting.expire",
    "hv3.setting.stock",
    "hv3.setting.sysconfig",

    // 预警
    "hv3.warning.outtime",
    "hv3.warning.overtake",

    // 手术间等其它业务模型
    "hv3.surgery.operating_room",
  ];

  for (let i = 0; i < destroyModels.length; i++) {
    const model = destroyModels[i];
    // 通过 models.<name>.DestroyWhere 清空对应表数据
    Process(`models.${model}.DestroyWhere`, {});
  }

  // 确保业务设置存在一条默认记录（避免后续读取到 undefined）
  try {
    const count = Process("models.hv3.setting.business.Count", {});
    if (!count || count === 0) {
      Process("models.hv3.setting.business.Create", {
        isShowInventoryResult: true,
        onShelfInboundMethod: "hasOrder",
        outboundMethod: "hasOrder",
        isEnableTakeUnreturnWarning: true,
        isEnableOverprivilegeWarning: true,
        isEnableStockWarning: true,
        isEnableExpiryWarning: true,
        isEnableAutoApplication: true,
        setTakeUnconsumedPromptTime: 30,
        expiryWarningDefaultValue: 30,
      });
    }
  } catch (e) {
    log.Error("%v", "resetKeepCoreTables ensure businessSetting failed: "+ e);
  }
}
