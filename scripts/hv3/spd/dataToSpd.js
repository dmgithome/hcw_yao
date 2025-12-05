/**
 * 向spd提交无单入库上架记录
 * @param {string} rfids 商品唯一码，多个用逗号分隔
 * @param {string} sdCode 智能柜唯一编码
 * @param {string} cabinetCode 上架货柜编码
 * @param {string} userName 操作人账号
 * @param {string} createDate 创建时间（格式：yyyy-MM-dd HH:mm:ss）
 * @returns {Promise<Object>} 返回接口响应数据
 */
function inboundRecordToSpd(params) {
    try {
        const { rfids, sdCode, cabinetCode, userName, createDate } = params;
        // 参数校验
        if (!rfids || !sdCode || !cabinetCode || !userName || !createDate) {
            throw new Error('缺少必填参数');
        }
        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交无单入库");
        if (!status) {
            throw new Error("提交无单入库未配置或未启用");
        }
        if (spdtype == 0) {
            //调用诺诺接口
            throw new Error("提交无单入库接口，诺浦未实现此接口，无法提交");
        } else {
            //调用第三方spd接口
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
            if (response.code === 200) {
                log.Info("提交无单入库成功");
                return Process("scripts.return.Success", [], "提交无单入库成功");
            }
            else {
                throw new Error(response.message);
            }
        }

    } catch (error) {
        log.Error("向spd提交无单入库失败:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            "异常:" + error.message
        );
    }
}

// 测试函数 - sdCode应使用实际的rpId
function test() {
    const spdParams = {
        "cabinetCode": "00:E0:B4:60:35:A3",
        "createDate": "2025-07-15 13:50:59",
        "rifds": "61,18",
        "sdCode": "4",  // sdCode = rpId
        "userName": "管理员"
    };

    inboundRecordToSpd(spdParams);
    console.log("提交无单入库完成");
}



/**
 * 向spd提交有单入库上架记录
 * @param {Object} params 请求参数
 * @param {string} params.sdCode 智能柜唯一编码
 * @param {string} params.userName 操作人账号
 * @param {string} params.createDate 创建时间（格式：yyyy-MM-dd HH:mm:ss）
 * @param {Array} params.orders 订单数组
 * @param {string} params.orders[].orderNo 订单编号
 * @param {Array} params.orders[].data 入库数据数组
 * @param {string} params.orders[].data[].cabinetCode 货柜编码
 * @param {string} params.orders[].data[].rfids 商品唯一码，多个用逗号分隔
 * @returns {Promise<Object>} 返回接口响应数据
 */
function hasOrderInboundRecordToSpd(params) {
    try {
        const { sdCode, userName, createDate, orders } = params;
        // 参数校验
        if (!sdCode || !userName || !createDate || !orders || !Array.isArray(orders) || orders.length === 0) {
            throw new Error('缺少必填参数或orders不是有效数组');
        }

        // 校验orders数组中的每个订单
        orders.forEach((order, index) => {
            if (!order.orderNo || !order.data || !Array.isArray(order.data) || order.data.length === 0) {
                throw new Error(`订单${index + 1}缺少orderNo或data数组`);
            }
            order.data.forEach((item, itemIndex) => {
                if (!item.cabinetCode || !item.rfids) {
                    throw new Error(`订单${index + 1}数据项${itemIndex + 1}缺少cabinetCode或rfids`);
                }
            });
        });

        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交有单入库");
        if (!status) {
            throw new Error("提交有单入库未配置或未启用");
        }

        if (spdtype == 0) {
            //调用诺诺接口
            throw new Error("提交有单入库接口，诺浦未实现此接口，无法提交");
        } else {
            // 透传完整参数给SPD接口
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
            if (response.code === 200) {
                log.Info("提交有单入库成功");
                return Process("scripts.return.Success", [], "提交有单入库成功");
            }
            else {
                throw new Error(response.message);
            }
        }

    } catch (error) {
        log.Error("向spd提交有单入库失败:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            "异常:" + error.message
        );
    }
}


// 测试函数 - sdCode应使用实际的rpId
function test2() {
    const spdParams = {
        "sdCode": "4",  // sdCode = rpId
        "userName": "管理员",
        "createDate": "2025-07-09 10:10:10",
        "orders": [
            {
                "orderNo": "165416515",
                "data": [
                    {
                        "cabinetCode": "00:E0:B4:60:35:A3",
                        "rfids": "13456156,1256215,256151"
                    }
                ]
            }
        ]
    };

    hasOrderInboundRecordToSpd(spdParams);
    console.log("提交有单入库完成");
}

/**
 * 向SPD提交无单退库记录
 * @param {Object} params 请求参数
 * @param {string} params.rfids 商品唯一码，多个用逗号分隔
 * @param {string} params.sdCode 智能柜唯一编码
 * @param {string} params.cabinetCode 货柜编码
 * @param {string} params.reason 退库原因
 * @param {string} params.username 操作人账号
 * @param {string} params.createDate 创建时间（格式：yyyy-MM-dd HH:mm:ss）
 * @returns {Promise<Object>} 返回接口响应数据
 */
function outboundRecordToSpd(params) {
    try {
        console.log("向SPD提交无单退库参数为：" + JSON.stringify(params));
        log.Info("向SPD提交无单退库参数为：" + JSON.stringify(params));
        const { rfids, sdCode, cabinetCode, reason, username, createDate } = params;
        // 增强参数校验
        if (!rfids || !sdCode || !cabinetCode || !reason || !username || !createDate) {
            throw new Error('缺失必填参数');
        }

        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交无单退库");
        if (!status) {
            throw new Error("无单退库接口未配置或未启用");
        }

        if (spdtype === 0) {
            throw new Error("无单退库接口，诺浦系统暂未实现");
        } else {
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);

            if (response.code === 200) {
                log.Info("无单退库提交成功");
                return Process("scripts.return.Success", null, "退库操作成功");
            }
            throw new Error(response.message);

        }
    } catch (error) {
        log.Error("SPD退库接口异常:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            "异常:" + error.message
        );
    }
}


/**
 * 向SPD提交有单退库记录
 * @param {Object} params 请求参数
 * @param {string} params.sdCode 智能柜唯一编码
 * @param {string} params.username 操作人账号
 * @param {string} params.createDate 创建时间（格式：yyyy-MM-dd HH:mm:ss）
 * @param {Array} params.orders 订单数组
 * @param {string} params.orders[].orderNo 订单编号 
 * @param {Array} params.orders[].data 退库数据数组
 * */
function hasOrderOutboundRecordToSpd(params) {
    try {
        console.log("向SPD提交有单退库参数为：" + JSON.stringify(params));
        log.Info("向SPD提交有单退库参数为：" + JSON.stringify(params));
        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交有单退库");
        if (!status) {
            throw new Error("有单退库接口未配置或未启用");
        }

        if (spdtype === 0) {
            throw new Error("有单退库接口，诺浦系统暂未实现");
        } else {
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);

            if (response.code === 200) {
                log.Info("有单退库提交成功");
                return Process("scripts.return.Success", null, "有退库操作成功");
            }
            throw new Error(response.message);

        }
    } catch (error) {
        log.Error("SPD有退库接口异常:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            "异常:" + error.message
        );
    }
}

/**
 * 提交货柜取用归还记录
 * @param {Object} params 请求参数
 * @param {Array} params.data 操作记录数组
 * @param {number} params.data[].consumeType 操作类型 0-取用 1-归还
 * @param {string} params.data[].rfid 耗材唯一码
 * @param {string} params.data[].sdCode 智能柜编码
 * @param {string} params.data[].createTime 操作时间(yyyy-MM-dd HH:mm:ss)
 * @param {string} params.data[].userName 操作用户
 * @param {string} params.data[].deptName 科室名称
 * @returns {Promise<Object>} 响应结果
 */
function takeAndReturnRecordsToSpd(params, mode) {
    try {
        console.log("向spd提交取用归还记录:", params);
        // params.forEach(record => {
        //     if ([undefined, null].includes(record.consumeType) 
        //         || !record.rfid 
        //         || !record.sdCode 
        //         || !record.createTime 
        //         || !record.userName 
        //         || !record.deptName) {
        //         throw new Error('记录缺少必填字段');
        //     }
        // });

        const [spdtype, status, url] = mode === "normal" ? Process("scripts.hv3.interface.getSpdUrlByName", "提交取用归还") : Process("scripts.hv3.interface.getSpdUrlByName", "提交手术取用归还记录");
        if (!status) {
            throw new Error("取用归还接口未启用");
        }

        if (spdtype === 0) {
            throw new Error("诺浦系统暂未实现此接口");
        } else {
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2",
                { data: params },
                url
            );

            if (response.code === 200) {
                log.Info("取用归还记录提交成功");
                return Process("scripts.return.Success", null, "操作成功");
            }
            throw new Error(response.message);
        }
    } catch (error) {
        console.log("提交取用归还记录失败:", error.message);
        log.Error("取用归还接口异常:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            `操作失败: ${error.message}`
        );
    }
}
// 提交确认单，id是确认单表的id
function submitConfirmationToSpd(id) {
    console.log("id", id);
    if (!id) {
        throw new Error("缺少必要参数：确认单ID");
    }

    const takeConfirm = Process(
        "models.hv3.log.TakeConfirm.Find",
        id,
        {}
    );
    if (!takeConfirm) {
        log.Error("确认单记录不存在，请检查确认单ID是否正确，提交的ID为：" + id);
        throw new Error("确认单记录不存在，请检查确认单ID是否正确，提交的ID为：" + id);
    }
    console.log("takeConfirm", takeConfirm);
    console.log("takeConfirm", takeConfirm.isObjection);
    if (!takeConfirm.isObjection) {
        return Process("scripts.return.Success", null, "反馈操作成功");
    }

    const takeReturnIds = [...takeConfirm.consumeConsumables];//数组
    const userID = takeConfirm.userID;
    if (!userID) {
        log.Error("确认单用户为null，无法向SPD提交");
        throw new Error("确认用户为null，无法向SPD提交");
    }
    console.log("userID", userID);
    const user = Process("models.admin.user.Get", {
        wheres: [{ column: "id", value: userID }],
        withs: {
            dept: { select: ["name"] },
        },
    })[0];
    console.log("user", user);
    if (!user) throw new Error("用户不存在");
    const userName = user.name;
    const deptName = user.dept?.name || "";
    const sdCode = Process("scripts.hv3.cabinet.cabinet_group.getBindSdCode");
    if (!sdCode) {
        log.Error("未查询到智能柜绑定信息,向spd提交确认单终止");
        throw new Error("未查询到智能柜绑定信息,向spd提交确认单终止");
    }

    //构造提交参数

    const detailList = Process("models.hv3.log.take_and_return_detail.get", {
        wheres: [
            {
                column: "id",
                value: takeReturnIds,
                op: "in",
            },
        ],
        withs: {
            operationRecord: {
                query: {
                    withs: {
                        user: { query: { select: ["id", "name"] } },
                    },
                },
            },
        },
        limit: 20000,
    });

    const consumeConsumables = detailList.map(item => {
        return {
            rfid: item.rfid,
            code: item.code,
            operationType: item.type,
            userName: item.user.name,
            operationDate: item.created_at,
        }
    }) || [];
    const params = {
        confirmUserName: userName,
        comfirmDate: takeConfirm.confirmTime,
        takeDate: takeConfirm.takeTime,
        feedbackType: takeConfirm.isObjection ? 2 : 1,
        deptName: deptName,
        sdCode: sdCode,
        consumeConsumables: consumeConsumables
    }
    log.Info("向SPD提交取用归还记录反馈参数:", JSON.stringify(params));
    console.log("向SPD提交取用归还记录反馈参数:", JSON.stringify(params));
    return feedbackTakeReturnRecordToSpd(params);
}

/**
 * 反馈科室前一天取货记录异常
 * @param {Object} params 请求参数
 * @param {string} params.confirmUserName 取货记录确认人
 * @param {string} params.comfirmDate 确认时间（yyyy-MM-dd HH:mm:ss）
 * @param {string} params.takeDate 取货日期（yyyy-MM-dd）
 * @param {number} params.feedbackType 取货记录确认类型 1-正常 2-异常
 * @param {string} params.deptName 科室名称
 * @param {string} params.sdCode 智能柜唯一编码
 * @param {Array} params.consumeConsumables 取用归还记录详情
 * @param {string} params.consumeConsumables[].rfid 耗材唯一码
 * @param {string} params.consumeConsumables[].code 耗材子编码
 * @param {string} params.consumeConsumables[].operationType 操作类型：take-取用；return-归还
 * @param {string} params.consumeConsumables[].userName 操作用户
 * @param {string} params.consumeConsumables[].operationDate 操作时间（yyyy-MM-dd HH:mm:ss）
 * @returns {Promise<Object>} 返回接口响应数据
 */
function feedbackTakeReturnRecordToSpd(params) {
    try {
        console.log("向SPD提交取用归还记录反馈参数:", JSON.stringify(params));
        log.Info("向SPD提交取用归还记录反馈参数:", JSON.stringify(params));

        // 参数校验
        const { confirmUserName, comfirmDate, takeDate, feedbackType, deptName, sdCode, consumeConsumables } = params;
        if (!confirmUserName || !comfirmDate || !takeDate || !feedbackType || !sdCode || !consumeConsumables) {
            throw new Error('缺少必填参数');
        }
        if (consumeConsumables.length > 0) {

            // 校验耗材记录详情
            consumeConsumables.forEach(item => {
                if (!item.rfid || !item.code || !item.operationType || !item.userName || !item.operationDate) {
                    throw new Error('耗材记录详情缺少必填字段');
                }
                if (!['take', 'return'].includes(item.operationType)) {
                    throw new Error(`操作类型${item.operationType}不合法，必须为take或return`);
                }
            });
        }

        // 获取SPD接口配置
        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交异常确认单");
        if (!status) {
            throw new Error("取用归还记录反馈接口未配置或未启用");
        }

        // 调用SPD接口
        if (spdtype === 0) {
            throw new Error("诺浦系统暂未实现取用归还记录反馈接口");
        } else {
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);
            if (response.code === 200) {
                log.Info("取用归还记录反馈提交成功");
                return Process("scripts.return.Success", response.data, "反馈操作成功");
            }
            throw new Error(response.message || "反馈操作失败");
        }
    } catch (error) {
        console.error("SPD取用归还记录反馈接口异常:", error.message);
        log.Error("SPD取用归还记录反馈接口异常:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            `反馈失败: ${error.message}`
        );
    }
}


// 校正库存
function correctInventoryToSpd(params) {
    try {
        console.log("向spd提交校正库存参数:", params);
        log.Info("向spd提交校正库存参数:", params);
        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交盘点数据异常反馈");

        if (!status) {
            throw new Error("向spd提交校正库存接口未配置或未启用");
        }

        if (spdtype === 0) {
            throw new Error("向spd提交校正库存接口，诺浦系统暂未实现");
        } else {
            const response = Process("scripts.hv3.spd.spd.SpdhttpPost2", params, url);

            if (response.code === 200) {
                log.Info("向spd提交校正库存交成功");
                return Process("scripts.return.Success", null, "向spd提交校正库存操作成功");
            }
            throw new Error(response.message);

        }
    } catch (error) {
        log.Error("SPD有退库接口异常:", error.message);
        return Process(
            "scripts.return.Error",
            null,
            400,
            "异常:" + error.message
        );
    }
}