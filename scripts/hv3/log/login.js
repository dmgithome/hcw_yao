var LOGINLOG_QUEUE_KEY = "hv3_loginlog_queue";
var __loginQueueCfg = null;

function parseBool(val) {
    if (val === undefined || val === null) return false;
    var s = String(val).toLowerCase();
    return s === "1" || s === "true" || s === "yes" || s === "on";
}

function getLoginQueueConfig() {
    if (__loginQueueCfg) return __loginQueueCfg;
    var cfg = {
        maxSize: 2000,
        batchSize: 100,
        maxPerFlush: 500,
        ttlSec: 86400,
        waitMs: 200,
        sleepMs: 50,
        logAll: false
    };
    try {
        var v1 = Process("utils.env.Get", "HV3_LOGINLOG_QUEUE_MAX");
        var s1 = String(v1 || "").trim();
        if (s1 !== "") {
            var n1 = Number(s1);
            if (!isNaN(n1) && n1 > 0) cfg.maxSize = n1;
        }
    } catch (e) {}
    try {
        var v2 = Process("utils.env.Get", "HV3_LOGINLOG_FLUSH_BATCH");
        var s2 = String(v2 || "").trim();
        if (s2 !== "") {
            var n2 = Number(s2);
            if (!isNaN(n2) && n2 > 0) cfg.batchSize = n2;
        }
    } catch (e) {}
    try {
        var v3 = Process("utils.env.Get", "HV3_LOGINLOG_QUEUE_TTL");
        var s3 = String(v3 || "").trim();
        if (s3 !== "") {
            var n3 = Number(s3);
            if (!isNaN(n3) && n3 > 0) cfg.ttlSec = n3;
        }
    } catch (e) {}
    try {
        var v3b = Process("utils.env.Get", "HV3_LOGINLOG_FLUSH_MAX");
        var s3b = String(v3b || "").trim();
        if (s3b !== "") {
            var n3b = Number(s3b);
            if (!isNaN(n3b) && n3b > 0) cfg.maxPerFlush = n3b;
        }
    } catch (e) {}
    try {
        var v4 = Process("utils.env.Get", "HV3_LOGINLOG_WAIT_MS");
        var s4 = String(v4 || "").trim();
        if (s4 !== "") {
            var n4 = Number(s4);
            if (!isNaN(n4) && n4 >= 0) cfg.waitMs = n4;
        }
    } catch (e) {}
    try {
        var v5 = Process("utils.env.Get", "HV3_LOGINLOG_LOG_ALL");
        cfg.logAll = parseBool(v5);
    } catch (e) {}
    __loginQueueCfg = cfg;
    return cfg;
}

function readQueue() {
    try {
        var raw = Process("stores.cache.Get", LOGINLOG_QUEUE_KEY);
        if (!raw) return [];
        var arr = JSON.parse(String(raw));
        return Array.isArray(arr) ? arr : [];
    } catch (e) {
        return [];
    }
}

function writeQueue(list) {
    try {
        var cfg = getLoginQueueConfig();
        Process("stores.cache.Set", LOGINLOG_QUEUE_KEY, JSON.stringify(list || []), cfg.ttlSec);
        return true;
    } catch (e) {
        return false;
    }
}

function enqueueLog(record) {
    var list = readQueue();
    var cfg = getLoginQueueConfig();
    var dropped = 0;
    if (cfg.maxSize > 0 && list.length >= cfg.maxSize) {
        dropped = list.length - cfg.maxSize + 1;
        if (dropped > 0) list = list.slice(dropped);
    }
    list.push(record);
    writeQueue(list);
    return { ok: true, size: list.length, dropped: dropped };
}

function logQueueMetric(level, type, data) {
    var payload = data || {};
    payload.type = type;
    payload.ts = Date.now ? Date.now() : new Date().getTime();
    var msg = "";
    try {
        msg = "[DB_METRIC] " + type + " " + JSON.stringify(payload);
    } catch (e) {
        msg = "[DB_METRIC] " + type;
    }
    try {
        if (typeof log !== "undefined" && log) {
            if (level === "error" && log.Error) return log.Error("%v", msg);
            if (level === "warn" && log.Warn) return log.Warn("%v", msg);
            if (log.Info) return log.Info("%v", msg);
        }
    } catch (e) {}
    try { console.log(msg); } catch (e) {}
}

function writeOneLoginLog(record) {
    Process("models.hv3.log.loginlog.Create", record);
}

function TxBatchCreate(payload) {
    var items = payload && Array.isArray(payload.items) ? payload.items : [];
    for (var i = 0; i < items.length; i++) {
        writeOneLoginLog(items[i]);
    }
    return items.length;
}

function FlushQueue() {
    var cfg = getLoginQueueConfig();

    var pending = readQueue();
    if (!pending || pending.length === 0) {
        return "empty";
    }

    var list = pending;
    if (cfg.maxPerFlush > 0 && list.length > cfg.maxPerFlush) {
        list = list.slice(0, cfg.maxPerFlush);
    }
    var remaining = pending.slice(list.length);
    var total = list.length;
    var written = 0;
    var failed = 0;
    try {
        while (list.length > 0) {
            var chunk = list.slice(0, cfg.batchSize);
            Process("scripts.hv3.log.login.TxBatchCreate", { items: chunk });
            written += chunk.length;
            list = list.slice(chunk.length);
        }
    } finally {
        // 保留未处理的剩余队列（含超出 maxPerFlush 的部分）
        writeQueue(remaining);
    }

    if (cfg.logAll || failed > 0 || total > 0) {
        logQueueMetric(failed > 0 ? "warn" : "info", "loginlog_flush", {
            ok: failed === 0,
            total: total,
            written: written,
            failed: failed
        });
    }
    return { total: total, written: written, failed: failed };
}

function addlog(params) {
    try {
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

        try {
            writeOneLoginLog(params);
        } catch (e) {
            log.Error("%v", "添加登录日志失败:" + e.message);
            return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
        }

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
