/**
 * 获取指定状态的预警数量
 *所有当前可见的预警页面里，预警条数总和(效期预警，库存预警，取用未归还，越权取用)
 *isShowExpire
*boolean 
*可选
*是否获取当前效期预警总数

*isShowInventory
*boolean 
*可选
*是否获取当前库存预警总数

*isShowOverTake
*boolean 
*是否越权取用总数
*可选
*isShowOverTime
*boolean 
*是否超时未归还总数
*可选
 */
function getAlertCount(params) {
  try {
    const { 
      isShowExpire = false, 
      isShowInventory = false,
      isShowOverTake = false,
      isShowOverTime = false 
    } = params;

    // 至少选择一个统计类型
    if (!isShowExpire && !isShowInventory && !isShowOverTake && !isShowOverTime) {
      throw new Error('至少需要选择一个统计类型');
    }

    const counts = {};

    // 效期预警统计（库存有效期状态）
    if (isShowExpire) {
      counts.expireCount = Process('models.hv3.stock.inventory.Count', {
        wheres: [{ column: 'expiryStatus', value: 'expired' }]
      });
    }

    // 库存预警统计（低于安全库存）
    if (isShowInventory) {
      counts.inventoryCount = Process('models.hv3.stock.inventory.Count', {
        wheres: [{ 
          column: 'quantity', 
          value: { $raw: 'safeQuantity' }, 
          operator: '<' 
        }]
      });
    }

    // 越权取用统计（操作日志）
    if (isShowOverTake) {
      counts.overTakeCount = Process('models.hv3.log.operation.Count', {
        wheres: [{ 
          column: 'operationType', 
          value: 'overtake' 
        }]
      });
    }

    // 超时未归还统计
    if (isShowOverTime) {
      counts.overTimeCount = Process('models.hv3.log.take_record.Count', {
        wheres: [
          { column: 'returnStatus', value: 'pending' },
          { 
            column: 'created_at', 
            value: { $raw: `NOW() - INTERVAL '7 DAY'` }, 
            operator: '<' 
          }
        ]
      });
    }

    return Process('scripts.return.Success', {
      expireNumber: counts.expireCount || 0,
      InventoryNumber: counts.inventoryCount || 0,
      overTakeNumber: counts.overTakeCount || 0,
      overTimeNumber: counts.overTimeCount || 0
    }, '统计成功');

  } catch (e) {
    log.Error('%v', '获取预警数量失败:' + e.message);
    return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
  }
}

 