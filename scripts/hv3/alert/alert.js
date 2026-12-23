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

function wzh() {

    console.log("wzh");
    // getAlertCount({
    //     isShowExpire: true, // 是否获取当前效期预警总数
    //     isShowInventory: true, // 是否获取当前库存预警总数
    //     isShowOverTake: true, // 是否越权取用总数
    //     isShowOverTime: true // 是否超时未归还总数
    // });
}
function getAlertCount(isShowExpire, isShowInventory, isShowOverTake, isShowOverTime) {
    try {
        // const {
        //     isShowExpire = false,
        //     isShowInventory = false,
        //     isShowOverTake = false,
        //     isShowOverTime = false
        // } = params;
        console.log("获取预警数量");
        console.log('params:', isShowExpire, isShowInventory, isShowOverTake, isShowOverTime);

        let data = {
            expireNumber: 0,
            InventoryNumber: 0,
            overTakeNumber: 0,
            gateUnclaimedNumber: 0,
            overTimeNumber: 0
        }
        // 至少选择一个统计类型
        if (!isShowExpire && !isShowInventory && !isShowOverTake && !isShowOverTime) {
            throw new Error('至少需要选择一个统计类型');
        }

        const query = new Query("default");
        // 效期预警统计（库存有效期状态）
        if (isShowExpire) {
            console.log("查询库存有效期状态");
            const count = query.Get({
                sql: {
                    stmt: "SELECT count(id) as num FROM inventory WHERE status='inStock' and expiryStatus='nearExpiry'",
                    args: [],
                },
            });
            console.log("count:", count[0].num);
            data.expireNumber = count[0].num;
        }

        // 库存预警统计（低于安全库存）
        if (isShowInventory) {
            console.log("查询库存预警");
            let { suppliesList, hasAppWithoutReplList } = Process(
                "scripts.hv3.schedules.autoApply.getStockStatus"
            );
            const appliedNum = hasAppWithoutReplList.length;
            const unappliedNum = suppliesList.length;
            data.InventoryNumber = appliedNum + unappliedNum;
        }

        // 越权取用统计（操作日志）
        if (isShowOverTake) {
            console.log("查询越权取用");
            // const count = query.Get({
            //     sql: {
            //         stmt: "SELECT count(id) as num FROM overtakeWarning WHERE handlingMethod='null' or handlingMethod=''",
            //         args: [],
            //     },
            // });
           const res= Process(
                "models.hv3.warning.overtake.get",
                {
                    wheres: [
                        {
                            column: "handlingMethod",
                            value: null,
                        },
                    ],
                },
            );
            const gateRows = query.Get({
                sql: {
                    stmt: "SELECT count(id) as num FROM gate_unclaimed_record WHERE handling_method IS NULL",
                    args: [],
                },
            });
            if (!Array.isArray(gateRows) || gateRows.length !== 1) {
                throw new Error("统计通道门未取用待处理数量失败");
            }
            data.gateUnclaimedNumber = Number(gateRows[0].num);
            data.overTakeNumber = res.length + data.gateUnclaimedNumber;
        }

        // 超时未归还统计
        if (isShowOverTime) {
            console.log("查询超时未归还");
            const count = query.Get({
                sql: {
                    stmt: "SELECT count(id) as num FROM inventory WHERE status='taken'",
                    args: [],
                },
            });
            data.overTimeNumber = count[0].num;
        }

        //console.log('data:', data);
        return Process('scripts.return.Success', data, '统计成功');

    } catch (e) {
        log.Error('%v', '获取预警数量失败:' + e.message);
        return Process('scripts.return.Error', null, 500, `异常:${e.message}`);
    }
}
