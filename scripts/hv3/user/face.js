// 人脸相关接口

// 获取人脸识别的地址
function getFaceServiceUrl() {
    let _mainCabinet = Process('scripts.hv3.cabinet.cabinet.getMainCabinetInfo');
    if (!_mainCabinet) {
        return Process('scripts.return.Error', null, 404, "未找到主柜信息,无法调用主柜摄像头,请先设置主柜");
    }
    return `http://${_mainCabinet.data.ipAddress}:7282` //"http://wqfg.healthsource.top" //
}


// 注册识别图片获取人脸信息接口
function getFaceInfoByRegisterPicture(params) {
    if (!params && !params.image) {
        return Process('scripts.return.Error', null, 404, "参数格式错误：请传入图片信息");
    }
    // 获取主柜地址
    let url = getFaceServiceUrl();
    // 判断是否是是字符串，如果不是return
    if (typeof url !== 'string') {
        return url;
    }
    const headers = {
        "Content-Type": "application/json",
    };
    try {
         //console.log("url", url+ "/get_first_face");

        // // /getMainCabinetInfo  post
        let res = Process("http.post", url + "/get_first_face", params, null, null, headers);
        console.log("res", res);
        if (res && res.code === 200 && res.data.Message ===
            "Success") {
            return Process('scripts.return.Success', res.data.Data, "获取人脸信息成功");
        }
        return Process('scripts.return.Error', res.data?.Message || "获取人脸信息失败", 404, "获取人脸信息失败2");
    } catch (error) {
        return Process('scripts.return.Error', error.message, 404, "获取人脸信息失败1");
    }
}

// 将人脸信息写入数据库接口
function writeFaceInfoToDB(data) {
    // Height Width Infos:{}
    if (!data && !data.Image && !data.Infos && data.userId) {
        return Process('scripts.return.Error', null, 404, "参数格式错误：请传入图片信息");
    }

    try {
        let { Image, Infos, userId, id } = data;

        // 根据uerId 获取id
        let isExist = Process("models.hv3.face.detect.Get", { "select": ["id"], "wheres": [{ column: "userId", value: userId }], "limit": 1 });

        let value = {
            face_img: Image,
            age: Infos[0]?.Age,
            userId,
            anti_spoofing_reality: Infos[0]?.AntiSpoofing?.Reality,
            left_eye_state: Infos[0]?.EyeState?.LeftEyeState,
            right_eye_state: Infos[0]?.EyeState?.RightEyeState,
            face_score: Infos[0]?.FaceInfo?.Score,
            gender: Infos[0]?.Gender,
            mask_result: Infos[0]?.MaskResult?.Status,
            recognize_data: Infos[0]?.RecognizeData?.join(",") || "",
        }
        let result;
        if (isExist && isExist.length > 0) {

            result = Process("models.hv3.face.detect.update", isExist[0].id, value)

        } else {
            result = Process("models.hv3.face.detect.Save", value)
        }

        return result

    } catch (error) {
        console.log("写入人脸信息失败：", error);
        return Process('scripts.return.Error', error.message, 404, "写入人脸信息失败");
    }
}

// 比较人脸信息接口
function recognize_face(faceServiceUrl, recognize_date) {

    const inputFeatures = recognize_date;

    // 定义一个函数，用于调用 dataSearch 处理器获取所有记录的 recognize_data 值

    function searchData() {
        // 调用 dataSearch 处理器，这里假设返回的数据格式与文档中描述的一致
        let data = Process("models.hv3.face.detect.Get", { "select": ["recognize_data", "id", "userId"], "limit": 1000 });
        return {
            items: data,
            total: data.length,
        };
    }

    // 定义一个函数，用于调用 compare_face 处理器比较两个特征值数组
    function compareFeatures(faceServiceUrl, features1, features2) {
        // 调用 compare_face 处理器，这里假设它能够接收两个特征值数组并返回比较结果
        //console.log('features1:',features1,'features2:',features2);
        const url = faceServiceUrl;
        // 定义请求体，通常是一个对象
        const body = {
            lfs: features1,
            rfs: features2
        };
        // 发送 POST 请求
        try {
            const response = Process("http.post", url, body);
            console.log('response:', response);
            return response.data;
        } catch (error) {
            console.error('Error sending POST request:', error);
            throw error;
        }
    }

    // 调用 searchData 函数获取所有记录

    const allData = searchData();
    //console.log(allData);
    // console.log("获取所有人脸特征值信息完毕", Date());
    // 初始化匹配的用户ID数组和匹配数量
    let matchingUserIds = [];

    let matchingFaceIds = [];
    let matchingCount = 0;
    //inputFeatures=allData.items[0].recognize_data;
    // 遍历所有获取到的记录
    // console.log("开始逐个对比人脸特征值", Date());
    let matchingUserIdsArray = []; // 用于存储匹配的用户ID数组
    allData.items?.forEach((item) => {
        // 从每个记录中提取 recognize_data 特征值
        const recordFeatures = item.recognize_data; //数据库的特征值

        const isMatch = compareFeatures(faceServiceUrl, inputFeatures, recordFeatures);

        // console.log("特征值匹配结果：", isMatch, "用户ID：", item.userId, "人脸ID：", item.id, "时间：", Date());
        // 如果特征值匹配
        if (isMatch) {
            // 将用户ID添加到匹配的用户ID数组中
            matchingUserIds.push(item.userId);
            matchingFaceIds.push(item.id);
            // 增加匹配数量
            matchingCount++;
            matchingUserIdsArray.push(item.userId);
        }
    });
    // 返回匹配的用户ID数组和匹配数量
    return {
        userIds: matchingUserIds,
        faceIds: matchingFaceIds,
        count: matchingCount,
        matchingUserIdsArray: matchingUserIdsArray
    };
}


// 人脸注册接口
function faceRegister(params) {
    try {
        let { userId, id, ...data } = params;
        // 调用获取图片信息接口
        let faceInfo = getFaceInfoByRegisterPicture(data);

        if (faceInfo.status !== 200) {
            return faceInfo;
        }
        let url = getFaceServiceUrl();
        if (typeof url !== 'string') {
            return url;
        }
        // 判断人脸信息是否存在
        let recognizeResult = recognize_face(url + "/CompareFaces", faceInfo.data.Infos[0].RecognizeData.join(","));
        if (recognizeResult.count > 0 && !recognizeResult.userIds.includes(userId)) {
            return Process("scripts.return.Error", null, 404, "人脸疑似已注册，请检查现有人员人脸信息，请勿重复注册")
        }
        // 不存在则写入数据库
        writeFaceInfoToDB({ userId, ...faceInfo.data });
        // 存在则返回人脸信息
        return Process("scripts.return.Success", null, "人脸注册成功")
    } catch (e) {
        return Process("scripts.return.Error", e.message?.data.message, 404, "人脸注册失败11")
    }
}

// 根据人脸ID 解绑人脸信息
function unbindFaceInfoById(id) {
    try {
        if (!id) {
            return Process("scripts.return.Error", null, 404, "参数格式错误：请传入人脸ID");
        }
        // 获取face 信息
        let faceInfo = Process("models.hv3.face.detect.get", {
            wheres: [
                { column: "id", value: id }
            ]
        });
        if (!faceInfo || faceInfo.length === 0) {
            return Process("scripts.return.Error", null, 404, "解绑失败，人脸信息不存在");
        }
        // 删除face 信息
        let result = Process("models.hv3.face.detect.destory", faceInfo[0].id);
        // 更新admin.user 中的人脸信息
        return Process("scripts.return.Success", null, "人脸解绑成功")
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "人脸解绑失败")
    }
}

// 根据用户ID 解绑人脸信息
function unbindFaceInfoByUserId(userId) {
    try {
        if (!userId) {
            return Process("scripts.return.Error", null, 404, "参数格式错误：请传入用户ID");
        }
        // 获取face 信息
        let faceInfo = Process("models.hv3.face.detect.get", {
            wheres: [
                { column: "userId", value: userId }
            ]
        })
        if (!faceInfo || faceInfo.length === 0) {
            return Process("scripts.return.Error", null, 404, "解绑失败，人脸信息不存在");
        }

        // 删除face 信息
        let result = Process("models.hv3.face.detect.destroy", faceInfo[0].id);
        // 更新admin.user 中的人脸信息
        return Process("scripts.return.Success", result, "人脸解绑成功")
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "人脸解绑失败")
    }
}


// 人脸登录

function faceLogin(params) {
    try {
        let { Image, Infos } = params;
        // 比较用户
        let url = getFaceServiceUrl();
        if (typeof url !== 'string') {
            return url;
        }
        let { status, data } = getFaceInfoByRegisterPicture(params)
        if (status !== 200) {
            return Process("scripts.return.Error", null, 404, "获取人脸信息失败");
        }

        // 判断人脸信息是否存在
        let recognizeResult = recognize_face(url + "/CompareFaces", data.Infos[0].RecognizeData.join(","));
        if (recognizeResult.count > 0) {
            // 如果找到唯一匹配的用户，提取user_id和face_id
            var userId = recognizeResult.userIds[0];
            var faceId = recognizeResult.faceIds[0];
            const loginResult = face_login(faceId, userId);
            if (loginResult.message == "处理成功") {
                //console.log('POST 请求成功:', response.data);
                //this.props.data = response.data;
                //yao_amis.logout(false);
                //loginResult.status = 200;
                //console.log(loginResult);
                closeVideoStream();
                return loginResult;

            }
        }
        return Process("scripts.return.Error", null, 404, "用户未注册或人脸信息不匹配");
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "人脸登录失败")
    }
}

function face_login(face_id, user_id) {
    var userIdFromFace = Process("models.hv3.face.detect.get", {
        select: [
            "userId"
        ],
        wheres: [
            { column: "id", value: face_id }
        ],
        limit: 1,
    })[0].userId;
    // console.log("userIdFromFace:", userIdFromFace, ",user_id", user_id);
    if (userIdFromFace != user_id) {
        throw new Exception(`用户id不正确！`);
    } else {

        return Process("scripts.amis.user.LoginById", userIdFromFace);
    }

}

// （硬件接口）开启视频流
function openVideoStream() {
    // /Face_test/start-stream POST
    try {
        let res = Process("http.post", getFaceServiceUrl() + "/Face_test/start-stream");

        // if (res && res.code === 200 && res.data.success === true) {

        // }
        // return Process('scripts.return.Error', res, 404, "开启视频流失败");
        return Process('scripts.return.Success', null, "开启视频流成功");
    } catch (e) {
        return Process('scripts.return.Error', e.message, 404, "开启视频流失败");
    }
}


// （硬件接口）关闭视频流
function closeVideoStream() {
    console.log("关闭视频流");

    // /Face_test/stop-stream POST  
    try {
        let res = Process("http.post", getFaceServiceUrl() + "/Face_test/stop-stream");
        if (res && res.code === 200 && res.data.success === true) {
            return Process('scripts.return.Success', res.data, "关闭视频流成功");
        }
        return Process('scripts.return.Error', res, 404, "关闭视频流失败");
    } catch (e) {
        return Process('scripts.return.Error', e.message, 404, "关闭视频流失败");
    }
}