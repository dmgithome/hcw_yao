// 与指静脉相关的方法

// 将新注册的指静脉信息保存到数据库中
function saveFingerprintToDB(params) {
    try {
        let { fingerID: userFID } = params;
        // 参数校验
        if (!userFID) {
            throw new Error('缺少必要参数：userFID');
        }

        // 因为写入这个接口还未开发，所以先将数据保存到数据库中，后续再写入
        console.log("因为写入这个接口还未开发，所以先将数据保存到数据库中，后续再写入");

        // let ret = writeFingerprintFeatureToDB({ id: userFID, veinValue: "templates" });
        //console.log("指静脉保存结果", ret);
        // 从主柜中获取指纹信息
        let { FingerData } = readFingerprintFeature(userFID)
        // let result = readFingerprintFeature(userFID);
        console.log("从主柜中获取指纹信息", FingerData);
        let { Data: templates, FingerId: FID } = FingerData;

        if (FingerData && templates && FID) {
            // //    将数据保存到数据库和其他货柜中
            writeFingerprintFeatureToDB({ id: FID, veinValue: templates });

            // 获取所有副柜消息
            let _secondaryCabinet = Process('scripts.hv3.cabinet.cabinet.getAllSecondaryCabinetInfo')

            if (_secondaryCabinet.length == 0) {
                return
            }

            let writeRs = writeFingerprintFeature({ id: FID, veinValue: templates, cabinetList: _secondaryCabinet.data })

            if (writeRs.status != 200) {
                return Process('scripts.return.Error', writeRs.data, 404, `存在${writeRs.data.length}个货柜写入指纹失败，可能是该货柜未开启或网络异常导致`);
            }

            return Process('scripts.return.Success', null, "指静脉注册成功");
        } else {
            return Process('scripts.return.Success', "主柜中未找到该用户的指纹信息，可能是未注册", "主柜中未找到该用户的指纹信息，可能是未注册")
        }

    } catch (e) {
        log.Error('指静脉注册失败: %v', e);
        return Process('scripts.return.Error',
            e.message,
            500,
            `指静脉注册失败：${e.message}`
        );
    }
}

// 清空所有指纹
function clearAllFingerprints() {
    try {
        // 调用硬件接口
        // 获取所有货柜信息
        const cabinets = Process('models.hv3.cabinet.cabinet.Get', {})
        if (!cabinets || cabinets.length === 0) {
            return Process('scripts.return.Error', null, 404, "未找到任何货柜信息");
        }
        let errorCount = [];
        // 遍历货柜信息，清空所有指纹
        cabinets.forEach(cabinet => {
            const cabinetIp = cabinet.ip; // 货柜IP
            const response = Process('http.post', `http://${cabinetIp}:7282/api/FingerVein/DelAll`, {},);
            if (response.code != 200 || response.data.success != true) {
                errorCount.push({ name: cabinet.name, ip: cabinetIp, error: response.data?.message || "删除货柜指静脉信息失败" });
            }
        })

        // 清空用户指纹信息
        const userFingerprints = Process('models.hv3.vein.vein.DestroyWhere', {})

        if (errorCount.length > 0) {
            return Process('scripts.return.Error', null, 404, `存在${errorCount.length}个货柜清空指纹失败`);
        }
        return Process('scripts.return.Success', null, "清空所有指纹成功");

    } catch (e) {
        log.Error('清空所有指纹失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `清空所有指纹失败：${e.message}`);
    }
}

// 删除所有货柜中的某个用户的指纹
function deleteFingerprint(userFID) {
    try {
        // 参数校验
        if (!userFID) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：userFID");
        }
        // 获取所有货柜信息
        const cabinets = Process('scripts.hv3.cabinet.cabinet.getCabinetList', 1)
       
        if (!cabinets.data || cabinets.data.length === 0) {
            return Process('scripts.return.Error', null, 404, "未找到任何货柜信息");
        }

        let errorCount = [];
        // 遍历货柜信息，删除所有用户的指纹
        cabinets.data.forEach(cabinet => {
            const cabinetIp = cabinet.ipAddress; // 货柜IP
            // cabinetIp + ':/api/FingerVein/DelSingle

            const response = deleteFingerprintByID(cabinetIp, userFID)
            console.log("删除指静脉信息", response)
            if (response.
                status != 200 || response.data?.Success != true) {
                errorCount.push({ name: cabinet?.name, ip: cabinetIp, error: response.data?.message || "0" });
            }
        })
        if (errorCount.length > 0) {
            return Process('scripts.return.Error', errorCount, 404, `存在${errorCount.length}个货柜删除指纹失败`);
        } else {
            return Process('scripts.return.Success', null, "删除所有货柜中的某个用户的指纹成功");
        }


    } catch (e) {
        log.Error('删除所有货柜中的某个用户的指纹失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `删除所有货柜中的某个用户的指纹失败：${e.message}`);
    }
}

// 根据用户ID(FID)读取主柜指纹特征
function readFingerprintFeature(id) {
    try {
        if (!id) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：userFID");
        }
        // 获取所有货柜信息
        const main_cabinet = Process("scripts.hv3.cabinet.cabinet.getMainCabinetInfo")
        if (!main_cabinet.data) {
            return main_cabinet
        }
        const cabinetIp = main_cabinet.data.ipAddress; // 主柜IP

        // const response = Process('http.post', `http://${cabinetIp}:7282/api/WeiDunVein/finger/${id}/upload`, {fingerId:id},);
        let FingerData = null;
        let response = null;



        // 添加3次重试逻辑
        for (let retry = 0; retry < 3; retry++) {
            const _response = Process('http.post', `http://${cabinetIp}:7282/api/WeiDunVein/finger/${id}/upload`, { fingerId: id });

            console.log("******", _response);
            if (_response.code === 200 && _response.data?.FingerData?.Data && _response.data?.FingerData?.Data !== "") {
                console.log("00000", _response)
                FingerData = _response.data.FingerData;
                return _response.data;
                break; // 成功获取后跳出循环
            }

            // 可添加延迟等待逻辑（如果需要）
            // await new Promise(resolve => setTimeout(resolve, 500));
        }

        if (!FingerData) {
            return Process('scripts.return.Error', null, 500, "读取指纹特征失败：三次尝试均未成功");
        }

        console.log("******", response)
        return response.code === 200 ? response.data : {};

    } catch (e) {
        log.Error('读取指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 500, `读取指纹特征失败：${e.message}`);
    }
}

// 将数据库中的指纹特征同步到所有柜子
function syncFingerprintFeature() {
    try {
        // 从数据库中获取所有用户的指纹特征
        const veinList = Process('models.hv3.vein.vein.Get', {
            limit: 10000, // 假设一次最多获取10000个用户
            offset: 0, // 从第0个用户开始获取
        })
        if (!veinList || veinList.length === 0) {
            return Process('scripts.return.Success', "数据库中没有任何用户的指纹特征", "数据库中没有任何用户的指纹特征");
        }
        // 获取所有货柜信息
        const cabinets = Process('scripts.hv3.cabinet.cabinet.getCabinetList', 1)
        if (!cabinets.data || cabinets.data.length === 0) {
            return Process('scripts.return.Error', null, 404, "未找到任何货柜信息,请先添加货柜信息");
        }
        veinList.forEach(vein => {
            const { userId, veinValue } = vein; // 用户ID和指纹特征值
            writeFingerprintFeature({ cabinetList: cabinets.data, id: userId, veinValue })
        })

        return Process('scripts.return.Success', null, "同步指纹特征成功");

    } catch (e) {
        log.Error('同步指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 500, `同步指纹特征失败：${e.message}`);
    }
}

// 根据用户ID向所有柜子写入指纹特征(副柜都重新写入)
function syncFingerprintFeatureByUserId(userId) {
    try {
        // 从数据库中获取所有用户的指纹特征
        const veinList = Process('models.hv3.vein.vein.Get', {
            wheres: [
                { column: "userID", value: userId } // 根据条件筛选
            ]
        })
        if (!veinList || veinList.length === 0) {
            return Process('scripts.return.Error', "数据库中没有该用户的指纹特征", 404, "数据库中没有该用户的指纹特征");
        }
        // 获取所有货柜信息
        const cabinets = Process('scripts.hv3.cabinet.cabinet.getCabinetList', 1)
        if (!cabinets.data || cabinets.data.length === 0) {
            return Process('scripts.return.Error', null, 404, "未找到任何货柜信息,请先添加货柜信息");
        }
        return writeFingerprintFeature({ cabinetList: cabinets.data, id: userId, veinValue: veinList[0].veinValue })

    } catch (e) {
        log.Error('同步指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 500, `同步指纹特征失败：${e.message}`);
    }
}

/**
 * 向其所有柜子写入指纹特征(副柜都重新写入)
 * 
 * @param {*} params 
 * cabinetList 所有(副柜)柜子信息
 * id 用户ID
 * veinValue 指纹特征值
 * @returns 
 */
function writeFingerprintFeature(params) {
    try {
        let { cabinetList, id, veinValue } = params;
        if (!cabinetList || !id || !veinValue) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：cabinetList,id,veinValue(特征值)");
        }
        if (!Array.isArray(cabinetList)) {
            return Process('scripts.return.Error', null, 400, "cabinetList 必须是数组类型");
        }
        if (cabinetList.length == 0) {
            return Process('scripts.return.Success', null, 200, "cabinetList 数组为空，无需写入指纹特征的副柜");
        }
        let errorCabinet = []; // 存储错误的柜子信息
        // 遍历所有柜子，写入指纹特征
        cabinetList.forEach(cabinet => {
            const cabinetIp = cabinet.ipAddress; // 柜子IP
            const body = {
                "FingerId": id,
                "GroupId": 1,
                "TemplateCount": 1,
                "FingerData": veinValue,
                "DeviceId": 255
            }
            // 是否需要删除原先可能存在的指纹特征？
            const response = Process('http.post', `http://${cabinetIp}:7282/api/WeiDunVein/finger/${id}/download`, body,);

            if (response.code != 200 || response.data.success != true) {
                errorCabinet.push({ name: cabinet.name, ip: cabinetIp, error: response.data || "写入指纹特征失败" });
            }
        })

        if (errorCabinet.length > 0) {
            return Process('scripts.return.Error', errorCabinet, 404, `存在${errorCabinet.length}个货柜写入指纹特征失败`);
        } else {
            return Process('scripts.return.Success', null, "写入指纹特征成功");
        }

    } catch (e) {
        log.Error('写入指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `写入指纹特征失败：${e.message}`);
    }
}


/** 向数据库写入指纹特征
 * cabinetList 所有柜子信息
 * id 用户ID
 * veinValue 指纹特征值
 * 
 * @param {*} params
 * id 用户ID
 * veinValue 指纹特征值
 * @returns
 */
function writeFingerprintFeatureToDB(params) {
    try {
        let { id, veinValue } = params;
        if (!id || !veinValue) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：id,veinValue(特征值)");
        }
        // 先判断该用户是都已经存在指纹特征
        const fingerprint = Process('models.hv3.vein.vein.Get', {
            wheres: [
                { column: "userID", value: id } // 根据条件筛选
            ]
        })
        if (fingerprint && fingerprint.length > 0) {
            ;
            // 存在则更新
            const result = Process('models.hv3.vein.vein.Update', fingerprint[0].id, { veinValue: veinValue });
        }
        else {
            // 不存在则创建
            const result = Process('models.hv3.vein.vein.Create', { userId: id, FID: id, veinValue: veinValue });

            console.log("写入指纹特征成功", result);

        }
        return Process('scripts.return.Success', null, "写入指纹特征成功");

    } catch (e) {
        log.Error('写入指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `写入指纹特征失败：${e.message}`);
    }
}


/**
 * 根据用户ID删除数据库和货柜中存储的指静脉特征
 * @param {*} id 用户ID
 * @returns 
 */
function deleteFingerprintFeature(params) {
    try {
        let { userFID: id } = params; // 解构参数，获取id和cabinetIp

        if (!id) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：userFID");
        }
        // 先删除柜子
        let _rs = deleteFingerprint(id)
        if (_rs.status != 200) {
            console.log("删除货柜指静脉信息失败：", _rs);
            // return _rs
        }
        // 删除数据库
        const result = Process('models.hv3.vein.vein.DestroyWhere', {
            wheres: [{ column: "userID", value: id }]
        })
        return Process('scripts.return.Success', null, "删除指纹特征成功");

    } catch (e) {
        log.Error('删除指纹特征失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `删除指纹特征失败：${e.message}`);
    }
}

// 指静脉登录
function veinLogin(params) {
    try {
        let { userFID: FID } = params; // 解构参数，获取id和cabinetIp

        if (!FID) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数：userFID");
        }
        //  根据FID 现在vein 表中进行查询
        const fingerprint = Process('models.hv3.vein.vein.Get', {
            wheres: [
                { column: "userID", value: FID } // 根据条件筛选
            ]
        })
        if (!fingerprint || fingerprint.length === 0) {
            return Process('scripts.return.Error', null, 404, "未找到该用户的指纹信息");
        }
        // 获取userID 从数据库中读取 veinValue
        const userId = fingerprint[0].userId; // 从数据库中读取 veinValue

        const user = Process("models.admin.user.Find", userId, {
            select: ["id", "status"]
        });

        if (!user || user.status !== "enabled") {
            return Process('scripts.return.Error', null, 403, "用户不存在或已被禁用");
        }

        const result = Process("scripts.amis.user.LoginById", userId);
        return result;

    } catch (e) {
        log.Error('指静脉登录失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `指静脉登录失败：${e.message}`);
    }
}


// 硬件接口封装
// 取消最后一次注册模板，清除缓冲区
/**
 * 
 * @param {string} ip 设备IP地址 
 * @returns 
 */
function cancelLastRegister(params) {
    try {
        // value [0:取消注册；1:写入设备数据库;2:回传上位机;4：清除缓冲区]
        let { ip, value = 4 } = params;

        // 判断value 是否为数字,且值是0,1,2,4中的一个
        if (isNaN(value) || ![0, 1, 2, 4].includes(value)) {
            return Process('scripts.return.Error', null, 400, "参数格式错误：value 必须是0,1,2,4中的一个");
        }

        let url = "http://" + ip + ":7282"; // 主柜IP
        let body = { operation: value };
        // 调用硬件接口

        const response = Process('http.post', url + '/api/WeiDunVein/register/end', body,);

        return Process('scripts.return.Success', response.data, "取消最后一次注册模板成功");

    } catch (e) {
        log.Error('取消最后一次注册模板失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `取消最后一次注册模板失败：${e.message}`);
    }
}

// 监测是否有手指
/**
 * 监测是否有手指 api/WeiDunVein/finger/check GET
 * @param {string} ip 设备IP地址
 * @returns {object} 监测结果
 */
function detectFinger(ip) {
    try {
        let url = "http://" + ip + ":7282"; // 主柜IP
        // 调用硬件接口
        const response = Process('http.get', url + '/api/WeiDunVein/finger/check');
        // {"Success":false,"Message":"响应数据不完整","ConfirmCode":null}

        return Process('scripts.return.Success', response.data, "监测是否有手指成功")
    } catch (e) {
        log.Error('监测是否有手指失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `监测是否有手指失败：${e.message}`);
    }
}


// 生物特征重复检测（使用1:N验证）
/**
 * 
 * @param {string} ip 设备IP地址

 * @returns {object} 验证结果   
 */
function verifyFingerprint(params) {
    try {
        let { ip, } = params;
        let url = "http://" + ip + ":7282"; // 主柜IP
        // 调用硬件接口
        const response = Process('http.post', url + '/api/WeiDunVein/verify/1-n', { deviceId: 0xFF });

        return Process('scripts.return.Success', response.data, "生物特征重复检测成功");

    } catch (e) {
        log.Error('生物特征重复检测失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `生物特征重复检测失败：${e.message}`);
    }
}

// 调用单次注册接口 /api/WeiDunVein/register
/**
 * 调用注册接口 /api/WeiDunVein/register
 * @param {string} ip 设备IP地址
 * @param {number} fingerId 手指ID
 * @param {number} groupId 组ID
 * @returns {object} 注册结果
 */
function registerFingerprint(params) {
    let { ip, fingerId, groupId } = params;
    try {
        let url = "http://" + ip + ":7282"; // 主柜IP
        let body = { fingerId: fingerId, groupId: groupId }; // 注册操作，手指ID为1，组ID为0
        // 调用硬件接口
        const response = Process('http.post', `${url}/api/WeiDunVein/register`, body,);
        console.log("**", response);

        return Process('scripts.return.Success', response.data, "注册成功");
    } catch (e) {
        log.Error('调用注册接口失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `调用注册接口失败：${e.message}`);
    }

}

// 快速获取固件版本信息 - 用户判断设备是否正常
/**
 * 快速获取固件版本信息 - 用户判断设备是否正常
 * @param {string} ip 设备IP地址
 * @returns {object} 固件版本信息
 * /
 */


//获取设备连接状态
/**
 * 获取设备连接状态 GET
 * @param {string} ip 设备IP地址
 * @returns {object} 设备连接状态
 */
function getDeviceStatus(ip) {
    try {
        // /api/WeiDunVein/status
        let url = "http://" + ip + ":7282"; // 货柜IP
        // 调用硬件接口 Get /api/WeiDunVein/status
        const response = Process('http.get', url + '/api/WeiDunVein/status');
        // {"Connected":true}
        if (response.data.Connected != true) {

            // 记录到error日志中 

            return Process('scripts.return.Error', response.data.Message, response.data.ConfirmCode, "获取设备连接状态失败");
        } else {
            return Process('scripts.return.Success', response.data, "获取设备连接状态成功");
        }


    } catch (e) {
        log.Error('获取设备连接状态失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `获取设备连接状态失败：${e.message}`);
    }


}

// 删除单个指静脉信息 `finger/${deleteConfig.value.fingerId}
/**
 * 删除单个指静脉信息 `finger/${deleteConfig.value.fingerId}
 * @param {string} ip 设备IP地址
 * @param {number} fingerId 手指ID
 * @returns {object} 删除结果
 */
function deleteFingerprintByID(ip, fingerId) {
    console.log("deleteFingerprintByID", ip, fingerId);
    try {
        let url = "http://" + ip + ":7282"; // 主柜IP
        // 调用硬件接口
        const response = Process('http.delete', url + `/api/WeiDunVein/finger/${fingerId}`);
        // {Success: false, Message: "响应数据不完整", ConfirmCode: null}
        console.log("删除结果", response);
        if (response.data.Success != true) {
            console.log("删除单个指静脉信息失败", response.data);
            return Process('scripts.return.Error', response.data, "删除单个指静脉信息失败");
        } else {
            console.log("删除单个指静脉信息成功", response.data);
            return Process('scripts.return.Success', response.data, "删除单个指静脉信息成功");
        }
    } catch (e) {
        log.Error('删除单个指静脉信息失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `删除单个指静脉信息失败：${e.message}`);
    }
}

function test1() {
    return deleteFingerprintByID("172.0.101.90", 1)
}


// 删除所有 fingers/all
/**
 * 删除所有 fingers/all
 * @param {string} ip 设备IP地址
 * @returns {object} 删除结果
 */
function deleteAllFingerprint(ip) {
    try {
        let url = "http://" + ip + ":7282"; // 主柜IP
        // 调用硬件接口
        const response = Process('http.delete', url + '/api/WeiDunVein/fingers/all');
        // {"Success":false,"Message":"响应数据不完整","ConfirmCode":null}
        if (response.data.Success != true) {
            return Process('scripts.return.Error', response.data.Message, response.data.ConfirmCode, "删除所有指静脉信息失败");
        } else {
            return Process('scripts.return.Success', response.data, "删除所有指静脉信息成功");
        }
    } catch (e) {
        log.Error('删除所有指静脉信息失败: %v', e);
        return Process('scripts.return.Error', e.message, 404, `删除所有指静脉信息失败：${e.message}`);
    }
}

function test() {
    console.log("test2");
    return deleteFingerprintByID("172.0.101.90", 4)
}