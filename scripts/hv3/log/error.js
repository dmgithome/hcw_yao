// 错误异常记录相关操作
// @author zlr

// 添加错误异常记录
function addErrorLog(params) {
    try {
        let { cabinetID = "", reason, status, type, position } = params;
        if (!["hardwareCommunicationException", "networkException", "mqttConnectionException", "spdException"].includes(type)) {
            throw new Error("type参数错误");
        }

        // 旧 Web 在状态更新后还会发送同一条离线告警。只兼容这类重复请求，保留接口鉴权。
        if (type === "hardwareCommunicationException" && reason === "设备离线" && status === "400"
            && params.datetime && Number.isSafeInteger(cabinetID) && cabinetID > 0) {
            const logged = new Query("default").Get({sql: {
                stmt: "SELECT id FROM SystemExceptionRecords WHERE cabinetID=? AND type=? AND reason=? AND status=? AND position=? AND time >= datetime('now','+8 hours','-2 minutes') LIMIT 1",
                args: [cabinetID, type, JSON.stringify(reason), status, position]
            }});
            if (logged.length) return { success: true, message: "设备离线已记录" };
        }

        // 统一使用服务器时间
        let time = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone")

        Process('models.hv3.log.error.Create', {
            cabinetID: cabinetID || "",
            type: type,
            reason: JSON.stringify(reason),
            status: status,
            time: time,
            position: position
        });
        return {
            success: true,
            message: "添加错误异常记录成功"
        }
    }
    catch (error) {
        log.Error('%v', "记录错误信息方法异常:" + error);
        return {
            success: false,
            message: error.message || "添加错误异常记录失败"
        }
    }
}

// 获取错误异常记录
function getErrorRecordList(param) {
    try {

        let { page = 1, pagesize = 10, date } = param;
        let query = {
            wheres: [],
            orders: [{ column: 'created_at', option: 'desc' }],
            withs: {
                cabinet: {
                    query: {
                        select: ['name']
                    }
                }
            }
        }
        if (date && date.length === 2) {
            const [startDate, endDate] = date.sort();
            query.wheres.push(
                { column: 'created_at', value: `${startDate} 00:00:00`, op: 'gt' },
                { column: 'created_at', value: `${endDate} 23:59:59`, op: 'lt' }
            );
        }

        let errorLog = Process('models.hv3.log.error.Paginate', query, page, pagesize);
        
        return Process("scripts.return.Success", {
            total: errorLog.total,
            page: errorLog.page,
            pagesize: errorLog.pagesize,
            items: errorLog.data
        }, "获取错误异常记录成功")

    } catch (error) {
        log.Error('%v', "获取错误信息方法异常:" + error);
        return {
            success: false,
            message: error.message || "获取错误异常记录失败"
        }
    }
}

