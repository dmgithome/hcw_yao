// 错误异常记录相关操作
// @author zlr

// 添加错误异常记录
function addErrorLog(params) {
    try {
        let { cabinetID = "", reason, status, type, position,datetime } = params;
        if (!["hardwareCommunicationException", "networkException", "mqttConnectionException", "spdException"].includes(type)) {
            throw new Error("type参数错误");
        }

        // 获取当前时间YYYY-MM-DD HH:MM:SS格式
        let time = datetime || Process("scripts.hv3.utils.time.testCurrentTimeInTimezone")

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

