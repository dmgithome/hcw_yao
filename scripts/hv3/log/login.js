function addlog(params) {
    try {
        console.log("添加日志 ", params);
        const { userID, type, way, result } = params;
        //验证参数
        if (!userID || !type || !way || !result) {
            return Process("scripts.return.Error", "userID、type、way、result参数不能为空", 400, "参数错误");
        }
        //验证类型
        if (type != "login" && type != "logout") {
            return Process("scripts.return.Error", "type类型必须为login或logout", 400, "类型错误");
        }
        //验证方式

        if (way != "account" && way != "fingerprint" && way != "face" && way != "nfc" && way != "manualogout" && way != "autologout") {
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
function getlog(params) {
    try {
        const { page, pagesize } = params;
        if (!page || page < 1 || !pagesize || pagesize < 1) {
            throw new Error("分页参数异常");
        }

        let wheres = [];
        if (params.userID) {
            wheres.push({
                column: "userID",
                value: params.userID,
            });
        }
        if (params.type) {
            wheres.push({
                column: "type",
                value: params.type,
            });
        }
        if (params.way) {
            wheres.push({
                column: "way",
                value: params.way,
            });
        }
        if (params.result) {
            wheres.push({
                column: "result",
                value: params.result,
                op: "match",
            });
        }
        if (Array.isArray(params.date) && params.date.length === 2) {
            //验证日期是否正确
            const start=params.date[0];
            const end=params.date[1];
            //验证日期格式
            if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)){
                throw new Error("日期格式异常");
            }
            if(start>end){
                throw new Error("日期参数异常");
            }

            wheres.push({
                column: "created_at",
                op: "gt",
                value: params.date[0] + ` 00:00:00`,
            });
            wheres.push({
                column: "created_at",
                op: "lt",
                value: params.date[1] + ` 23:59:59`,
            });
        }
        const withs = {
            user: { query: { select: ["name"] } },
        };
        console.log("wheres",wheres);
        const data = Process("models.hv3.log.loginlog.Paginate",
            {
                order: [{ column: "id", option: "desc" }], 
                wheres,
                withs
            },
            page,
            pagesize
        );
        console.log("data",data);
        return Process("scripts.return.Success", data, "获取日志成功");
    } catch (e) {
        console.log("获取日志失败:", e.message);
        log.Error("%v", "获取日志失败:" + e.message);
        return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
    }

}
function test() {
    console.log("测试       ");
    const params = {
        userID:"1",
        page:1,
        pagesize:1
    };
    getlog(params);
}