// 出厂重置方法-除用户表，接口管理表，系统设置表之外
function reset() {
  // 清空货柜相关数据
  Process('models.hv3.cabinet.smart_cabinet_bind.update', 1, { rpId: 0, rpName: '' });
  Process('models.hv3.cabinet.cabinet.DestroyWhere', {});

  // 清空耗材消耗记录
  Process('models.hv3.consumption.consumption.DestroyWhere', {});

  // 清空字典数据
  Process('models.hv3.dictionary.all.DestroyWhere', {});
  Process('models.hv3.dictionary.location.DestroyWhere', {});

  // 清空生物识别数据
  Process('models.hv3.face.detect.DestroyWhere', {});

  // 清空日志记录
  Process('models.hv3.log.apply_detail.DestroyWhere', {});
  Process('models.hv3.log.apply_order.DestroyWhere', {});
  Process('models.hv3.log.consumable_log.DestroyWhere', {});
  Process('models.hv3.log.error.DestroyWhere', {});
  Process('models.hv3.log.inbound_and_return_detail.DestroyWhere', {});
  Process('models.hv3.log.inbound_and_return_order.DestroyWhere', {});
  Process('models.hv3.log.InventoryAbnormalRecord.DestroyWhere', {});
  Process('models.hv3.log.take_and_return_detail.DestroyWhere', {});
  Process('models.hv3.log.take_and_return.DestroyWhere', {});
  Process('models.hv3.log.TakeConfirm.DestroyWhere', {});

  // 清空NFC卡数据
  Process('models.hv3.nfc.nfc_card_recognition_data.DestroyWhere', {});

  // 清空设置数据
  Process('models.hv3.setting.auto_apply.DestroyWhere', {});
  Process('models.hv3.setting.business.DestroyWhere', {});
  Process('models.hv3.setting.expire.DestroyWhere', {});
  Process('models.hv3.setting.stock.DestroyWhere', {});

  // 清空库存数据
  Process('models.hv3.stock.inventory.DestroyWhere', {});
  Process('models.hv3.stock.pending_inbound_order.DestroyWhere', {});
  Process('models.hv3.stock.return_order.DestroyWhere', {});

  // 清空静脉识别数据
  Process('models.hv3.vein.vein.DestroyWhere', {});

  // 清空预警数据
  Process('models.hv3.warning.outtime.DestroyWhere', {});
  Process('models.hv3.warning.overtake.DestroyWhere', {});

  // 注意：根据需求保留用户表（admin.user）、接口管理表和系统设置表
}