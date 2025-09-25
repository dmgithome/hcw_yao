// 人脸相关接口

// 获取人脸识别的地址（支持通过环境变量覆盖，便于安卓端配置）
// 优先读取：FACE_SERVICE_BASE_URL（完整含协议，如 http://192.168.1.10:7282）
// 其次：根据主柜 IP + FACE_SERVICE_PORT（默认为 7282）拼装
function getFaceServiceUrl() {
    // 1) 优先检查环境变量覆盖
    try {
        const baseFromEnv = Process('utils.env.Get', 'FACE_SERVICE_BASE_URL');
        if (baseFromEnv && typeof baseFromEnv === 'string' && baseFromEnv.trim() !== '') {
            return baseFromEnv.trim();
        }
    } catch (e) {
        // 忽略读取失败，走默认流程
    }

    // 2) 获取主柜地址，按端口拼装
    let _mainCabinet = Process('scripts.hv3.cabinet.cabinet.getMainCabinetInfo');
    if (!_mainCabinet) {
        return Process('scripts.return.Error', null, 404, "未找到主柜信息,无法调用主柜摄像头,请先设置主柜");
    }

    let port = 7282;
    try {
        const portEnv = Process('utils.env.Get', 'FACE_SERVICE_PORT');
        if (portEnv) {
            const p = parseInt(String(portEnv), 10);
            if (!isNaN(p) && p > 0) port = p;
        }
    } catch (e) {
        // keep default 7282
    }

    return `http://${_mainCabinet.data.ipAddress}:${port}`;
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
    //console.log("getFaceInfoByRegisterPicture params:", params);
    // const body = {
    //   "image": params.image      
    // }
    try {
        //console.log("url", url+ "/get_first_face");

        // // /getMainCabinetInfo  post
        //console.log("post get_first_face");
        let res = Process("http.post", url + "/arcsoft/face/detect-feature", params, null, null, headers);
        //console.log("/arcsoft/face/detect-feature结果", "res.data",res.data,"res.code",res.code, "res.data.Message",res.data.Message);
        if (res && res.code === 200)// && res.data.Message ===            "Success") 
          {  //console.log("检测到人脸res", res);
            return Process('scripts.return.Success', res.data, "获取人脸信息成功");
        }
        return Process('scripts.return.Error', res.data?.Message || "获取人脸信息失败", 404, "获取人脸信息失败2");
    } catch (error) {
        return Process('scripts.return.Error', error.message, 404, "获取人脸信息失败1");
    }
}

// 将人脸信息写入数据库接口
function writeFaceInfoToDB(data) {
    // Height Width Infos:{}
    //console.log("writeFaceInfoToDB data:", data);
    if (!data && !data.Image && !data.Infos && data.userId) {
        return Process('scripts.return.Error', null, 404, "参数格式错误：请传入图片信息");
    }
    
    try {
        let { Image, Infos, userId, id } = data;

        // 根据uerId 获取id
        let isExist = Process("models.hv3.face.detect.Get", { "select": ["id"], "wheres": [{ column: "userId", value: userId }], "limit": 1 });
        //console.log("isExist", isExist);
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
            recognize_data: Infos[0]?.RecognizeData || "",
        }
        let result;
        if (isExist && isExist.length > 0) {
            //console.log("更新人脸信息", isExist[0].id, value);
            result = Process("models.hv3.face.detect.update", isExist[0].id, value)

        } else {
            //console.log("写入人脸信息", value);
            result = Process("models.hv3.face.detect.Save", value)
        }

        return result

    } catch (error) {
        console.log("写入人脸信息失败：", error);
        return Process('scripts.return.Error', error.message, 404, "写入人脸信息失败");
    }
}
// 定义一个函数，用于调用 dataSearch 处理器获取所有记录的 recognize_data 值
function searchData() {
    // 调用 dataSearch 处理器，这里假设返回的数据格式与文档中描述的一致
    let data = Process("models.hv3.face.detect.Get", { "select": ["recognize_data", "id", "userId"], "limit": 1000 });
    return {
        items: data,
        total: data.length,
    };
}
const FACE_PREFIX = "face:";
function clearFaceCache() {
  const keys = Process("stores.cache.Keys") || [];
  keys.forEach(k => {
  const ks = String(k);
  if (ks.startsWith(FACE_PREFIX)) {
  Process("stores.cache.Del", ks);
  }
  });
  }
function cacheFace() {
  clearFaceCache(); // 先清空 face:* 缓存
  const allData = searchData();
  let n = 0;
  allData.items?.forEach((item) => {
    if (!item || item.id == null) return;
    // 1) 缓存键（可按需加前缀避免冲突）
    const key = "face:" + String(item.id);
    // 2) 组合 JSON 字符串作为 value
    const payload = {
        id: item.id,
        userId: item.userId ?? null,
        recognize_data: item.recognize_data ?? null,
    };
    const value = JSON.stringify(payload);
    //console.log("缓存人脸信息", key, value);
    // 3) 写入 LRU（第三参为 TTL 秒，LRU 会忽略；Redis/Badger 会生效）
    Process("stores.cache.Set", key, value, 0);
    n++;
  });
  return n;
}

// 比较人脸信息接口
function recognize_face(faceServiceUrl, recognize_date, face_img = null, type = "login") {

    const inputFeatures = recognize_date;

    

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
            //console.log('response:', response);
            return response.data;
        } catch (error) {
            console.error('Error sending POST request:', error);
            throw error;
        }
    }

    // 调用 searchData 函数获取所有记录
    //console.log("开始获取所有人脸特征值信息", Date());
    //const allData = searchData();
    //console.log(allData);
    //console.log("获取所有人脸特征值信息完毕", allData);
    // 初始化匹配的用户ID数组和匹配数量
    let matchingUserIds = [];

    let matchingFaceIds = [];
    let matchingCount = 0;
    //inputFeatures=allData.items[0].recognize_data;
    // 遍历所有获取到的记录
    //console.log("开始逐个对比人脸特征值", Date());
    let matchingUserIdsArray = []; // 用于存储匹配的用户ID数组

    const keys = Process("stores.cache.Keys"); // 所有键
    const faceKeys = keys.filter(k => String(k).startsWith("face:"));

    const result = {};
    faceKeys.forEach(k => {
      const raw = Process("stores.cache.Get", k);
      if (raw !== undefined && raw !== null) {
         try { result[k] = JSON.parse(raw); } catch { result[k] = raw; }
        // 从每个记录中提取 recognize_data 特征值
        const recordFeatures = result[k].recognize_data; //数据库的特征值
        //console.log("userid，faceid:", result[k].userId, result[k].id);
        //console.log("faceServiceUrl,inputFeatures,recordFeatures:", faceServiceUrl, inputFeatures, recordFeatures);
        const isMatch = compareFeatures(faceServiceUrl, inputFeatures, recordFeatures);
        if (isMatch) {
            // 将用户ID添加到匹配的用户ID数组中
            matchingUserIds.push(result[k].userId);
            matchingFaceIds.push(result[k].id);
            // 增加匹配数量
            matchingCount++;
            matchingUserIdsArray.push(result[k].userId);
            console.log("特征值匹配结果：", isMatch, "用户ID：", result[k].userId, "人脸ID：", result[k].id, "时间：", Date());
            // if(type==="register"){
            //       // 异步记录人脸识别匹配日志
            // try {
            //     //  new Job("scripts.hv3.user.face.writeFaceTraceLog" 异步好像不生效
            //     writeFaceTraceLog({
            //         type: type,
            //         userId: item.userId,
            //         faceId: item.id,
            //         recognize_data: item.recognize_data,
            //         face_img: item.face_img || null,
            //         current_user_recognize_data: inputFeatures,
            //         matchResult: isMatch,
            //         current_user_face_img: face_img
            //     });
            // } catch (logError) {
            //     console.error("启动异步日志记录失败:", logError.message);
            //     // 不影响主流程，继续执行
            // }
            // }
          
        }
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

function recreateFeatures(){
    // 调用 searchData 函数获取所有记录
    // 定义一个函数，用于调用 dataSearch 处理器获取所有记录的 recognize_data 值
    try {
        function searchImgData() {
            // 调用 dataSearch 处理器，这里假设返回的数据格式与文档中描述的一致
            let data = Process("models.hv3.face.detect.Get", { "select": ["face_img", "id", "userId"], "limit": 1000 });
            return {
                items: data,
                total: data.length,
            };
        }
        const allData = searchImgData();
        //console.log("重建特征值获取到的人脸图片信息", allData);
        allData.items?.forEach((item) => {
            let faceInfo = getFaceInfoByRegisterPicture({ image: item.face_img });
            //console.log("重建特征值faceInfo from getFaceInfoByRegisterPicture", faceInfo);
            if (faceInfo.status === 200) {
                let recognize_data = faceInfo.data.featureBase64;
                //console.log("重建特征值recognize_data", recognize_data);
                let userId = item.userId;
                let id = item.id;
                writeFaceInfoToDB({ userId, id, ...faceInfo.data.Data });
            }
        })
        return Process("scripts.return.Success", null, "重建特征值成功")
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "重建特征值失败")
    }
}
// 人脸注册接口
function faceRegister(params) {
    try {
        let { userId, id, ...data } = params;
        // 调用获取图片信息接口
        //console.log("faceRegister", params);
        let faceInfo = getFaceInfoByRegisterPicture(data);
        //console.log("faceInfo from getFaceInfoByRegisterPicture", faceInfo);
        if (faceInfo.status !== 200) {
            return faceInfo;
        }
        let url = getFaceServiceUrl();
        if (typeof url !== 'string') {
            return url;
        }
        // 判断人脸信息是否存在
        //let recognizeResult = recognize_face(url + "/CompareFaces", faceInfo.data.Data.Infos[0].RecognizeData, faceInfo.data.Data.Image, "register");
        //console.log("recognizeResult", recognizeResult);
        //console.log("开始调用人脸识别搜索接口,faceInfo.data.Data.Image:",faceInfo.data.Data.Image);
        let recognizeResult =arcsoftFeatureSearch(url + "/arcsoft/face/search-feature", faceInfo.data.featureBase64);
        //console.log("注册时已存在人脸recognizeResult", recognizeResult);
        if (recognizeResult.score > 0.8){// && !recognizeResult.userIds.includes(userId)) {
            return Process("scripts.return.Error", null, 404, `人脸疑似已注册，请检查现有人员人脸信息，请勿重复注册。（人脸类似用户ID：${recognizeResult.userId}}）`)
        }
        // 不存在则写入数据库
        writeFaceInfoToDB({ userId, ...faceInfo.data.Data });
        //console.log("开始调用注册接口,faceInfo.data.Data.Image:",faceInfo.data.Data.Image);
        let registerResult = arcsoftFaceRegister(url + "/arcsoft/face/register", faceInfo.data.Data.Image, userId);
        //console.log("注册registerResult", registerResult);
        return Process("scripts.return.Success", null, "人脸注册成功")
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "人脸注册失败11")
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

function arcsoftFaceSearch(faceServiceUrl, face_img=null) {        
        const url = faceServiceUrl;
        // 定义请求体，通常是一个对象
        const body = {
            image: face_img
        };
        // 发送 POST 请求
        try {
            const response = Process("http.post", url, body);
            //console.log('response:', response);
            return response.data;
        } catch (error) {
            console.error('Error sending POST request:', error);
            throw error;
        }
}

function arcsoftFeatureSearch(faceServiceUrl, feature=null) {        
        const url = faceServiceUrl;
        // 定义请求体，通常是一个对象
        const body = {
            featureBase64: feature
        };
        // 发送 POST 请求
        try {
            const response = Process("http.post", url, body);
            console.log(' arcsoftFeatureSearch response:', response);
            return response.data;
        } catch (error) {
            console.error('Error sending POST request:', error);
            throw error;
        }
}

function arcsoftFaceRegister(faceServiceUrl, face_img=null, userId=null) {        
        const url = faceServiceUrl;
        // 定义请求体，通常是一个对象
        const body = {
            image: face_img,
            name: userId
        };
        // 发送 POST 请求
        try {
            const response = Process("http.post", url, body);
            //console.log('response:', response);
            return response.data;
        } catch (error) {
            console.error('Error sending POST request:', error);
            throw error;
        }
}
// 人脸登录

function faceLogin(params) {
    try {
        //let newDate = new Date(); 
        console.log("开始人脸识别登录时间",Date());
        //let { Image, Infos } = params;
        // 比较用户
        let url = getFaceServiceUrl();
        if (typeof url !== 'string') {
            return url;
        }
        let { status, data } = getFaceInfoByRegisterPicture(params)
        console.log("人脸识别登录getFaceInfoByRegisterPicture完成", Date());
        //console.log("getFaceInfoByRegisterPicture status ,data",status, data);
        if (status !== 200) {
            //console.log("获取人脸信息失败", data);
            return Process("scripts.return.Error", null, 404, "获取人脸信息失败");
        }
        //console.log("开始获取recognizeResult",data);
        // 判断人脸信息是否存在
        //console.log("开始获取,data.Infos[0].RecognizeData,data.Image", data.Data.Infos[0].RecognizeData,data.Data.Image);
        //let recognizeResult = recognize_face(url + "/CompareFaces", data.Data.Infos[0].RecognizeData, data.Data.Image, "login");
        let recognizeResult =arcsoftFeatureSearch(url + "/arcsoft/face/search-feature", data.featureBase64);
        console.log("登录搜索人脸特征arcsoftFeatureSearch完成", Date(),recognizeResult);
        if (recognizeResult.score > 0.8) {
            // 如果找到唯一匹配的用户，提取user_id和face_id
            //var userId = recognizeResult.userIds[0];
            //var faceId = recognizeResult.faceIds[0];
            var userId = recognizeResult.name;
            var faceId = recognizeResult.faceId;
            //console.log("faceId, userId", faceId, userId);
            console.log("开始调用人脸识别登录接口face_login",Date());
            const loginResult = face_login(faceId, userId);
            console.log("人脸识别登录接口face_login调用完成",Date());
            //console.log("人脸识别登录结果", loginResult);
            if (loginResult.message == "处理成功") {
                //console.log('POST 请求成功:', response.data);
                //this.props.data = response.data;
                //yao_amis.logout(false);
                //loginResult.status = 200;
                //console.log(loginResult);
                //closeVideoStream();
                console.log("正常结束人脸识别登录时间",Date());
                return loginResult;

            }
        }
        
        console.log("结束人脸识别登录时间",Date());
        return Process("scripts.return.Error", null, 404, "用户未注册或人脸信息不匹配");
    } catch (e) {
        return Process("scripts.return.Error", e.message, 404, "人脸登录失败")
    }
}

function face_login(face_id, user_id) {
    // var userIdFromFace = Process("models.hv3.face.detect.get", {
    //     select: [
    //         "userId"
    //     ],
    //     wheres: [
    //         { column: "id", value: face_id }
    //     ],
    //     limit: 1,
    // })[0].userId;
    // // console.log("userIdFromFace:", userIdFromFace, ",user_id", user_id);
    // if (userIdFromFace != user_id) {
    //     throw new Exception(`用户id不正确！`);
    // } else {

        return Process("scripts.amis.user.LoginById", user_id);
    //}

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

function testFace() {
    let item = {
        userId: "1", // 替换为实际的用户ID
        id: "1", // 替换为实际的人脸ID
        recognize_face: "8888888888888888888888", // 替换为实际的人脸特征值
        face_img: "base64_encoded_image" // 替换为实际的人脸图片数据

    }

    let inputFeatures = "8888888888888888888888"; //数据库的特征值

    console.log("开始测试异步日志写入...");

    // 方式1：使用异步Job调用（推荐，与第150行保持一致）
    try {
        console.log("启动异步日志写入任务...");
        const job = new Job("scripts.hv3.user.face.writeFaceTraceLog", {
            userId: item.userId,
            faceId: item.id,
            recognize_data: item.recognize_face,
            face_img: item.face_img,
            current_user_recognize_data: inputFeatures, // 注意：使用正确的字段名
            matchResult: true,
            action: "face_recognition_test"
        });

        console.log("异步任务已启动");

    } catch (asyncError) {
        console.error("异步调用失败:", asyncError.message);

        // 方式2：备用同步调用
        console.log("使用同步方式写入日志...");
        try {
            const result = writeFaceTraceLog({
                userId: item.userId,
                faceId: item.id,
                recognize_data: item.recognize_face,
                face_img: item.face_img,
                current_user_recognize_data: inputFeatures, // 注意：使用正确的字段名
                matchResult: true,
                action: "face_recognition_test_sync"
            });
            console.log("同步日志写入结果:", result);
        } catch (syncError) {
            console.error("同步日志写入也失败:", syncError.message);
        }
    }
}

// 公共的人脸识别日志写入方法（异步调用）
function writeFaceTraceLog(logData) {
    try {
        const logFilePath = "logs/face_trace_record.log";
        console.log("异步写入人脸识别日志，路径:", logFilePath);

        // 创建日志目录（如果不存在）
        try {
            console.log("创建目录 logs...");
            const mkdirResult = Process("fs.system.MkdirAll", "logs", 0o755);
            console.log("创建目录结果:", mkdirResult);
        } catch (e) {
            console.log("创建目录错误:", e.message);
        }

        // 构建日志记录
        const logEntry = {
            timestamp: Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"),
            type: logData.type,
            userId: logData.userId,
            faceId: logData.faceId,
            recognize_data: logData.recognize_data,
            face_img: logData.face_img,
            current_user_recognize_data: logData.current_user_recognize_data,
            current_user_face_img: logData.current_user_face_img,
            matchResult: logData.matchResult,
        };

        console.log("构建的日志记录:", JSON.stringify(logEntry, null, 2));

        // 将日志记录转换为JSON字符串并添加换行符
        const logLine = JSON.stringify(logEntry) + "\n";
        console.log("日志行长度:", logLine.length);

        // 检查日志文件是否存在，读取现有内容
        let existingContent = "";
        console.log("检查文件是否存在...");
        const fileExists = Process("fs.system.Exists", logFilePath);
        console.log("文件存在:", fileExists);

        if (fileExists) {
            try {
                console.log("读取现有文件内容...");
                existingContent = Process("fs.system.ReadFile", logFilePath);
                console.log("现有内容长度:", existingContent ? existingContent.length : 0);
            } catch (e) {
                console.log("读取文件错误:", e.message);
                existingContent = "";
            }
        }

        // 将新内容追加到现有内容后面
        const newContent = existingContent + logLine;
        console.log("新内容总长度:", newContent.length);

        // 写入完整内容到文件
        console.log("写入文件...");
        const writeResult = Process("fs.system.WriteFile", logFilePath, newContent, "0644");
        console.log("写入结果:", writeResult);

        // 验证写入是否成功
        console.log("验证写入结果...");
        const verifyExists = Process("fs.system.Exists", logFilePath);
        console.log("写入后文件存在:", verifyExists);

        if (verifyExists) {
            const verifyContent = Process("fs.system.ReadFile", logFilePath);
            console.log("写入后文件内容长度:", verifyContent ? verifyContent.length : 0);
        }

        console.log("异步人脸识别日志写入完成:", logFilePath);
        return { success: true, message: "日志写入成功" };
    } catch (logError) {
        console.error("异步日志写入失败:", logError.message);
        console.error("错误堆栈:", logError.stack);
        return { success: false, message: logError.message };
    }
}
