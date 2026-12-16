//与 nfc 相关方法

// 注册/重新绑定新 nfc 卡号信息
function registerNfcInfo(params) {
    try {
        const card = typeof params?.cardNumber === 'string' ? params.cardNumber : '';
        const userId = Number(params?.userId);
        const id = params?.id == null ? null : Number(params.id);
        if (!card.trim() || !/^[\x20-\x7e]+$/.test(card) || !Number.isSafeInteger(userId) || userId <= 0 ||
            (id !== null && (!Number.isSafeInteger(id) || id <= 0))) {
            return Process('scripts.return.Error', null, 400, "卡号或用户信息无效");
        }

        // 先核对绑定关系。换卡仅能修改该用户已有的那条记录。
        const bindings = Process('models.hv3.nfc.nfc_card_recognition_data.Get', {
            select: ['id'],
            wheres: [{ column: 'userId', value: userId }]
        }) || [];
        const canBind = id === null
            ? bindings.length === 0
            : bindings.length === 1 && Number(bindings[0].id) === id;
        if (!canBind) {
            return Process('scripts.return.Error', null, 409, "绑定信息已变化，请刷新用户列表后重试");
        }

        // 同一卡号可能以旧摘要、旧换卡明文或 Base64 出现。只查重，不更改其他用户的绑定。
        const encoded = Process('encoding.base64.Encode', card);
        const legacy = Process('yao.crypto.hash', 'SHA1', card);
        const existing = Process('models.hv3.nfc.nfc_card_recognition_data.Get', {
            select: ['id'],
            wheres: [{ column: 'cardNumber', op: 'in', value: [encoded, legacy, card] }]
        });
        if (existing && existing.length) {
            return Process('scripts.return.Error', null, 409, "卡号已存在，无法被多次注册");
        }

        if (id !== null) {
            const updated = Process('models.hv3.nfc.nfc_card_recognition_data.Update', id, { cardNumber: encoded });
            return Process('scripts.return.Success', updated, "NFC卡号信息更新成功");
        }
        const created = Process('models.hv3.nfc.nfc_card_recognition_data.Create', {
            cardNumber: encoded,
            userId
        });
        return Process('scripts.return.Success', created, "请求成功");
    } catch (e) {
        if (String(e.message).includes('UNIQUE constraint failed: NfcCardRecognitionData.cardNumber')) {
            return Process('scripts.return.Error', null, 409, "卡号已存在，无法被多次注册");
        }
        log.Error('%v', '注册 NFC 卡号信息失败');
        return Process('scripts.return.Error', null, 500, "注册 NFC 卡号信息失败");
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
    if (!params?.nfcID || !params.userID) {
        return Process('scripts.return.Error', null, 400, "缺少必要参数");
    }
    return registerNfcInfo({ id: params.nfcID, userId: params.userID, cardNumber: params.cardNumber });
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

        // 根据加密卡号查询用户id
        let nfcData = Process("models.hv3.nfc.nfc_card_recognition_data.Get", {
            wheres: [{
                column: "cardNumber",
                value: encryptedCard
            }]
        });

       
        if (!nfcData || nfcData.length === 0) {
            encryptedCard = Process("yao.crypto.hash", "SHA1", cardNumber);
            let _nfc = Process("models.hv3.nfc.nfc_card_recognition_data.Get", {
                wheres: [{
                    column: "cardNumber",
                    value: encryptedCard
                }]
            });
          
            if (!_nfc || _nfc.length === 0) {
                return Process('scripts.return.Error', "未找到匹配的NFC卡信息", 404, "未找到匹配的NFC卡信息");
            }

            nfcData = _nfc;

        }

        const userId = nfcData[0].userId;
      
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


