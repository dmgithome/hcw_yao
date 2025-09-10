//与 nfc 相关方法

// 注册/重新绑定新 nfc 卡号信息
function registerNfcInfo(params) {
    try {
        // 参数校验
        if (!params.cardNumber || !params.userId) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数");
        }

        const encryptedCard = Process("encoding.base64.Encode", params.cardNumber);

        let option = {
            wheres: [{ column: 'cardNumber', value: encryptedCard },

            ],
        }
        if (!params.id) {
            option.wheres.push({ column: 'userId', value: params.userId })
        }
        // 检查卡号是否已存在
        const existingCard = Process('models.hv3.nfc.nfc_card_recognition_data.Get', option);

        if (existingCard && existingCard.length > 0) {
            return Process('scripts.return.Error', null, 404, "卡号已存在或该用户已经绑定了其他卡号");
        }
        if (params.id) {
            let _rs = Process('models.hv3.nfc.nfc_card_recognition_data.update', params.id, { cardNumber: params.cardNumber })
            return Process('scripts.return.Success', _rs, "NFC卡号信息更新成功");
        }

        // 插入新的 nfc 信息
        const newNfc = Process('models.hv3.nfc.nfc_card_recognition_data.Create', {
            cardNumber: encryptedCard,
            userId: params.userId
        })
        return Process('scripts.return.Success', newNfc, "请求成功");

    } catch (e) {
        // 如果错误信息包含UNIQUE constraint failed: NfcCardRecognitionData.cardNumber，说明卡号已存在
        if (e.message.includes('UNIQUE constraint failed: NfcCardRecognitionData.cardNumber')) {
            return Process('scripts.return.Error', null, 404, "卡号已存在，无法被多次注册");
        }
        log.Error('%v', '注册 nfc 卡号信息异常:' + e);
        return Process('scripts.return.Error', e.message, 404, "注册 nfc 卡号信息失败");
    }
}



// 根据用户ID 获取 nfc 卡号信息
function getNfcInfoByUserID(userID) {
    try {
        // 参数校验
        if (!userID) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数");
        }
        // 查询 nfc 信息
        const nfcInfo = Process('models.hv3.nfc.nfc_card_recognition_dataGet', {
            wheres: [{ column: 'userID', value: userID }]
        })
        if (nfcInfo && nfcInfo.length > 0) {
            return Process('scripts.return.Success', nfcInfo, "请求成功");
        } else {
            return Process('scripts.return.Error', null, 404, "未找到对应的 nfc 信息");
        }

    } catch (e) {
        log.Error('%v', '根据用户ID 获取 nfc 卡号信息异常:' + e);
        return Process('scripts.return.Error', e.message, 404, "根据用户ID 获取 nfc 卡号信息失败");
    }
}

// 根据用户ID 修改 nfc 卡号信息
function updateNfcInfoByUserID(params) {
    try {
        // 参数校验
        if (!params.cardNumber || !params.userID) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数");
        }
        // 检查卡号是否已存在
        const existingCard = Process('models.hv3.nfc.nfc_card_recognition_dataGet', {
            wheres: [{ column: 'cardNumber', value: params.cardNumber }]
        });

        if (existingCard && existingCard.length > 0) {
            return Process('scripts.return.Error', null, 404, "卡号已存在,无法被多次注册");
        }
        // 更新 nfc 信息
        const updateNfc = Process('models.hv3.nfc.nfc_card_recognition_dataUpdate', params.nfcID, {
            cardNumber: params.cardNumber,
            userID: params.userID
        })
        return Process('scripts.return.Success', "NFC修改成功", "请求成功");

    } catch (e) {
        log.Error('%v', '根据用户ID 修改 nfc 卡号信息异常:' + e);
        return Process('scripts.return.Error', e.message, 404, "根据用户ID 修改 nfc 卡号信息失败");
    }
}

// 根据用户ID 删除 nfc 卡号信息
function deleteNfcInfoByUserID(targetUserId) {
    try {
        // 参数校验
        if (!targetUserId) {
            return Process('scripts.return.Error', null, 400, "缺少必要参数userID");
        }
        // 获取当前登录用户信息
        const currentUserId = Process("session.get", "user_id");
        const currentUser = Process("models.admin.user.Find", currentUserId, {
            select: ["id", "type", "name"]
        });
        console.log("当前登录用户信息", currentUser);


        // 权限验证 - 进允许本人，管理员，超级管理员操作
        const isAuthorized = ['super', 'admin'].includes(currentUser.type) || currentUser.roleID === 1 || currentUser.id === Number(targetUserId);

        if (!isAuthorized) {
            return Process('scripts.return.Error', null, 403, "无权执行此操作");
        }

        let userID = targetUserId;
        // 查询 nfc 信息
        const nfcInfo = Process('models.hv3.nfc.nfc_card_recognition_data.Get', {
            wheres: [{ column: 'userID', value: userID }]
        })
        if (nfcInfo && nfcInfo.length > 0) {
            // 删除 nfc 信息
            const deleteNfc = Process('models.hv3.nfc.nfc_card_recognition_data.Destroy', nfcInfo[0].id);

            return Process('scripts.return.Success', "NFC删除成功", "请求成功");
        }
        else {
            return Process('scripts.return.Error', null, 404, "删除失败，未找到该用户对应的 nfc 信息");
        }
    } catch (e) {
        log.Error('%v', '根据用户ID 删除 nfc 卡号信息异常:' + e);
        return Process('scripts.return.Error', e.message, 404, "根据用户ID 删除 nfc 卡号信息失败");
    }
}

// nfc 登录接口验证
function nfcLogin(params) {
    try {
        let { cardNumber, IP } = params;

        // AES加密卡号
        let encryptedCard;

        encryptedCard = Process("encoding.base64.Encode", cardNumber);

        if (!encryptedCard) {

        }

        // 根据加密卡号查询用户id
        const nfcData = Process("models.hv3.nfc.nfc_card_recognition_data.Get", {
            wheres: [{
                column: "cardNumber",
                value: encryptedCard
            }]
        });

        console.log("用户信息", nfcData);

        let userId = null

        if (!nfcData || nfcData.length === 0) {
            encryptedCard = Process("yao.crypto.hash", "SHA1", cardNumber);
            let _nfc = Process("models.hv3.nfc.nfc_card_recognition_data.Get", {
                wheres: [{
                    column: "cardNumber",
                    value: encryptedCard
                }]
            });
            if (!nfcData || nfcData.length === 0) {
                return Process('scripts.return.Error', "未找到匹配的NFC卡信息", 404, "未找到匹配的NFC卡信息");
            } else {
                userId = _nfc[0].userId;
            }
        }

        userId = nfcData[0].userId;
        const user = Process("models.admin.user.Find", userId, {
            select: ["id", "status"]
        });

        if (!user || user.status !== "enabled") {
            return Process('scripts.return.Error', null, 403, "用户不存在或已被禁用");
        }

        // 调用现有登录方法
        const result = Process("scripts.amis.user.LoginById", userId);
        return result;

    } catch (e) {
        log.Error('%v', 'nfc 登录接口验证异常:' + e);
        return Process('scripts.return.Error', e, 500, "NFC登录失败");
    }
}
