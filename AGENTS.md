  以下为仓库相关信息,push代码自动应用以下信息,不要让用户输入用户名和密码
  远程主分支为:main
  gitea:https://gitea.healthsource.top/dm/hcw_yao.git
  用户名:dm
  密码:18649008350

前端项目路径:"\\wsl.localhost\Ubuntu\home\dm\code\HCW\hcw_web_app"

---

## SQLite 编码规范（防止数据库锁死）

### 核心原则

**1. 连接管理三大铁律**
- ✅ 每个请求/脚本独立使用数据库连接
- ✅ 使用 Yao Process API 管理事务
- ✅ 避免长时间持有事务锁

**2. 事务处理黄金法则**
```typescript
// ❌ 错误示范：事务中执行耗时操作
Process("scripts.myapp.badTransaction", () => {
    const trx = new Query().Begin();
    try {
        trx.Run("INSERT INTO users (name) VALUES (?)", ["Harry"]);
        // 危险！长时间处理逻辑
        heavyComputation();
        Thread.Sleep(10000);
        trx.Commit();
    } catch (e) {
        trx.Rollback();
        throw e;
    }
});

// ✅ 正确示范：事务外处理耗时操作
Process("scripts.myapp.goodTransaction", () => {
    // 先完成耗时操作
    const result = heavyComputation();

    // 快速执行事务
    const trx = new Query().Begin();
    try {
        trx.Run("INSERT INTO users (name, data) VALUES (?, ?)", ["Harry", result]);
        trx.Run("UPDATE stats SET count = count + 1");
        trx.Commit();
    } catch (e) {
        trx.Rollback();
        throw e;
    }
});
```

### Yao 引擎最佳实践

**规范 1：启用 WAL 模式（在启动脚本中配置）**

创建 `scripts/init/database.ts`：
```typescript
/**
 * 数据库初始化脚本
 * 在 Yao 启动时设置 SQLite 优化参数
 */
function Init() {
    const query = new Query();

    // 启用 WAL 模式和性能优化
    query.Run("PRAGMA journal_mode=WAL");
    query.Run("PRAGMA synchronous=NORMAL");
    query.Run("PRAGMA busy_timeout=30000");  // 30秒超时
    query.Run("PRAGMA foreign_keys=ON");
    query.Run("PRAGMA cache_size=-64000");   // 64MB 缓存

    console.log("SQLite WAL 模式已启用");
}

// 导出供 Yao 调用
export { Init };
```

在 `app.yao` 中注册启动钩子：
```json
{
  "name": "HCW Yao Admin",
  "hooks": {
    "OnStart": ["scripts.init.database.Init"]
  }
}
```

**规范 2：使用 Model API（自动管理连接）**
```typescript
// ✅ 推荐：使用 Model API
Process("scripts.user.create", (name: string, email: string) => {
    // Yao Model API 自动管理连接和事务
    const userId = Process("models.user.Create", {
        name: name,
        email: email,
        status: "active"
    });
    return userId;
});

// ✅ 批量操作使用 EachSave
Process("scripts.user.batchCreate", (users: any[]) => {
    const model = Process("models.user.Get");
    users.forEach(user => {
        model.Create(user);
    });
});
```

**规范 3：Query API 事务模式**
```typescript
// ✅ 正确的事务处理
Process("scripts.order.checkout", (orderId: number, items: any[]) => {
    const trx = new Query().Begin();

    try {
        // 事务内只做数据库操作
        for (const item of items) {
            trx.Run(
                "INSERT INTO order_items (order_id, product_id, qty) VALUES (?, ?, ?)",
                [orderId, item.productId, item.quantity]
            );
            trx.Run(
                "UPDATE products SET stock = stock - ? WHERE id = ?",
                [item.quantity, item.productId]
            );
        }

        trx.Run(
            "UPDATE orders SET status = ? WHERE id = ?",
            ["completed", orderId]
        );

        trx.Commit();
        return { success: true };
    } catch (e) {
        trx.Rollback();
        throw e;
    }
});
```

**规范 4：避免在 API Handler 中长时间持锁**
```typescript
// ❌ 错误：API Handler 中的长事务
// apis/order.http.yao
{
  "path": "/order/:id/complete",
  "guard": "bearer-jwt",
  "process": "scripts.order.badComplete"
}

// scripts/order.ts
function badComplete(id: number) {
    const trx = new Query().Begin();
    // 危险！HTTP 请求可能超时，事务一直持有锁
    const result = callExternalAPI();  // 外部 API 可能很慢
    trx.Run("UPDATE orders SET status = ? WHERE id = ?", ["completed", id]);
    trx.Commit();
}

// ✅ 正确：先调用外部服务
function goodComplete(id: number) {
    // 1. 先完成外部操作
    const result = callExternalAPI();

    // 2. 快速更新数据库
    const trx = new Query().Begin();
    try {
        trx.Run("UPDATE orders SET status = ?, external_ref = ? WHERE id = ?",
                ["completed", result.ref, id]);
        trx.Commit();
    } catch (e) {
        trx.Rollback();
        throw e;
    }
}
```

**规范 5：后台任务中的连接管理**

创建 `schedules/sync.sch.yao`：
```json
{
  "name": "数据同步任务",
  "schedule": "*/5 * * * *",
  "process": "scripts.tasks.syncData"
}
```

在 `scripts/tasks.ts` 中：
```typescript
/**
 * 后台任务 - 每次执行都使用独立连接
 */
function syncData() {
    try {
        // Yao 的 Model/Query API 每次调用都是独立连接
        const records = Process("models.sync_queue.Get", {
            wheres: [{ column: "status", value: "pending" }],
            limit: 100
        });

        records.forEach(record => {
            // 每条记录独立处理，避免长事务
            const trx = new Query().Begin();
            try {
                // 处理单条记录
                trx.Run("UPDATE sync_queue SET status = ? WHERE id = ?",
                        ["processing", record.id]);

                // 执行同步逻辑（事务外）
                const result = syncToRemote(record);

                trx.Run("UPDATE sync_queue SET status = ?, result = ? WHERE id = ?",
                        ["completed", JSON.stringify(result), record.id]);
                trx.Commit();
            } catch (e) {
                trx.Rollback();
                console.error(`同步失败: ${e.message}`);
            }
        });
    } catch (e) {
        console.error(`任务执行失败: ${e.message}`);
    }
}

export { syncData };
```

### 完整检查清单

```
✅ 启动时设置 PRAGMA journal_mode=WAL
✅ 设置 PRAGMA busy_timeout=30000（30秒）
✅ 优先使用 Model API（自动管理连接）
✅ Query API 事务要快速，避免嵌套长逻辑
✅ API Handler 中先完成外部调用，再执行数据库事务
✅ 后台任务每次迭代使用独立事务
✅ 批量操作分批处理，每批提交一次
✅ 捕获异常并正确回滚事务
✅ 使用参数化查询防止 SQL 注入
✅ 避免在事务中调用外部 API 或文件 I/O
```

### 调试锁问题

在 `.env` 中启用调试日志：
```bash
YAO_DB_LOG=true
YAO_LOG_LEVEL=debug
```

在脚本中检查数据库状态：
```typescript
function checkDbStatus() {
    const query = new Query();

    // 检查 WAL 模式
    const journalMode = query.Get("PRAGMA journal_mode");
    console.log("Journal mode:", journalMode);

    // 检查连接状态
    const busy = query.Get("PRAGMA busy_timeout");
    console.log("Busy timeout:", busy);

    // 检查锁状态（仅 SQLite 3.37+）
    try {
        const locks = query.Get("PRAGMA lock_status");
        console.log("Lock status:", locks);
    } catch (e) {
        console.log("Lock status not available");
    }
}
```

### 导致锁死的三大常见错误

1. **事务中调用外部 API 或执行文件 I/O**（阻塞事务）
2. **在 API Handler 中长时间持有事务锁**（HTTP 超时导致锁不释放）
3. **后台任务使用全局事务处理大批量数据**（长时间锁定表）

遵循以上规范，Yao 项目的 SQLite 锁死问题将不会出现！

### SQLite 常见问题速查
1. **缺失索引**：没有为常用字段（如 `user_id`、`order_id`）建索引会导致 process 执行缓慢。创建复合索引时注意最左前缀，且尽量在模型定义里声明 `@index`。
2. **SELECT * 与 N+1 查询**：在脚本/API 中大量 `Model.Query()` 返回全字段会浪费 IO；处理列表时优先使用 join/single query，而不是 per-row `Process('models.xxx.Get')`。
3. **数据类型混用**：Yao 的 SQLite 默认仍使用 TEXT/INTEGER。统一用 Unix 时间戳存储日期，布尔使用 0/1 + `CHECK`，避免同一列同时写入字符串或 NULL 导致排序异常。
4. **写入并发限制**：WAL 也只能允许一个写事务。多个 process 不能同时在数据库中写入，后台任务要串行化写操作或改用队列。
5. **外键与 ALTER TABLE 限制**：每次连接执行 `PRAGMA foreign_keys = ON`；Yao 的模型迁移不会自动支持 DROP COLUMN/ADD CONSTRAINT，复杂变更需手动建表复制。
6. **维护与备份**：启用 WAL 后会生成 `*.db-wal` / `*.db-shm`，备份时需 checkpoint 并一起复制，删除记录后必须执行 `VACUUM` 才能收回磁盘。

掌握这些问题，才能在开发时快速定位性能或一致性异常。
