function addlog(params) {
    try {
        console.log("添加日志 ", params);
        const {userID, type, way, result} = params;
        //验证参数
        if (!userID || !type || !way || !result) {
            return Process("scripts.return.Error", "userID、type、way、result参数不能为空", 400, "参数错误");
        }
        //验证类型
        if (type != "login" && type != "logout") {
            return Process("scripts.return.Error", "type类型必须为login或logout", 400, "类型错误");
        }
        //验证方式
        if (way != "account" && way != "fingerprint" && way != "face" && way != "nfc") {
            return Process("scripts.return.Error", "way类型必须为account、fingerprint、face或nfc", 400, "方式错误");
        }

        //添加
        Process("models.hv3.log.loginlog.Create", params);
        console.log("添加登录日志成功");
        return Process("scripts.return.Success", null, "添加登录日志成功");
    } catch (e) {
        console.log("添加登录日志失败:", e.message);
        log.Error("%v", "添加登录日志失败:" + e.message);
        return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
    }
}
function test() {
    console.log("测试       ");
    const params = {
        "userID": 1,
        "type": "login1",
        "way": "account",
        "result": "成功"
    };
    addlog(params);
}