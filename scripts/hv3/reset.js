// 出厂重置方法-除用户表，接口管理表，系统设置表之外
function reset() {
  // 清空货柜相关数据
  Process('models.hv3.cabinet.smart_cabinet_bind.update', 1, { rpId: "", rpName: '' });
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

// 更新interface 表中的数据
function updateInterfaceTable() {
  // 批量更新
  let data = [
    {
      "id": 1,
      "interfaceChineseName": "地址",
      "interfaceName": "spd地址",
      "status": "enable",
      "type": "spdAddress",
      "value": "http://w9.ao-tu.com/SPD-API"
    },
    {

      "id": 2,
      "interfaceChineseName": "耗材字典",
      "interfaceName": "耗材字典",
      "status": "enable",
      "type": "spd",
  
      "value": "/listGoods"
    },
    {
      "id": 3,
      "interfaceChineseName": "唯一码查询",
      "interfaceName": "唯一码查询",
      "status": "enable",
      "type": "spd",

      "value": "/QueryStock"
    },
    {
      "id": 4,
      "interfaceChineseName": "科室申领",
      "interfaceName": "科室申领",
      "status": "enable",
      "type": "spd",
      "value": "/apply/add"
    },
    {
   
      "id": 5,
      "interfaceChineseName": "提交无单入库",
      "interfaceName": "提交无单入库",
      "status": "stop",
      "type": "spd",
      "value": "/admin/foreign/sub/AddNoOrder"
    },
    {
      "id": 6,
      "interfaceChineseName": "提交无单退库",
      "interfaceName": "提交无单退库",
      "status": "stop",
      "type": "spd",
     
      "value": "/admin/foreign/sub/ReturnNoOrder"
    },
    {
     
      "id": 7,
      "interfaceChineseName": "提交取用归还",
      "interfaceName": "提交取用归还",
      "status": "enable",
      "type": "spd",
     
      "value": "/device/takeAndeReturnRecords"
    },
    {
 
      "id": 8,
      "interfaceChineseName": "获取消耗单",
      "interfaceName": "获取消耗单",
      "status": "enable",
      "type": "spd",
   
      "value": "/ConsumeList"
    },
    {
     
      "id": 9,
      "interfaceChineseName": "获取退库单",
      "interfaceName": "获取退库单",
      "status": "enable",
      "type": "spd",
   
      "value": "/return/order/detail"
    },
    {
   
      "id": 10,
      "interfaceChineseName": "获取上架单",
      "interfaceName": "获取上架单",
      "status": "enable",
      "type": "spd",
    
      "value": "/out/order/detail"
    },
    {
 
      "id": 11,
      "interfaceChineseName": "绑定仓库",
      "interfaceName": "绑定仓库",
      "status": "enable",
      "type": "spd",
  
      "value": "/Repository/bind"
    },
    {
    
      "id": 12,
      "interfaceChineseName": "解绑仓库",
      "interfaceName": "解绑仓库",
      "status": "enable",
      "type": "spd",
    
      "value": "/Repository/unbind"
    },
    {
    
      "id": 13,
      "interfaceChineseName": "所有仓库",
      "interfaceName": "所有仓库",
      "status": "enable",
      "type": "spd",
    
      "value": "/Repository/get"
    },
    {
    
      "id": 14,
      "interfaceChineseName": "提交异常确认单",
      "interfaceName": "提交异常确认单",
      "status": "enable",
      "type": "spd",
      "value": "/device/feedback"
    }
  ]
  data.forEach(item => {
    Process('models.hv3.interface.interface.update', item.id, item); // 假设id是主键
  });
}