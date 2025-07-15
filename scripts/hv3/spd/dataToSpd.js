/**
 * 向spd提交入库上架记录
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

function test() {
    const spdParams = {
        rfids: "RFID-20250701-0001,RFID-20250801-0002", // RFID列表
        sdCode: "SD-2025-001",       // 智能柜编码
        cabinetCode: "CAB-001", // 货柜编码
        reason: "测试退库原因",       // 退库原因
        username: "admin",         // 操作账号
        createDate: "2025-07-01 10:00:00" // 时间格式
    };

    outboundRecordToSpd(spdParams);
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
function takeAndReturnRecordsToSpd(params) {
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

        const [spdtype, status, url] = Process("scripts.hv3.interface.getSpdUrlByName", "提交取用归还");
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