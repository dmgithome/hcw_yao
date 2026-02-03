# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览（Big Picture）

这是一个 **Yao 0.10.x** 应用，目标是提供“模型驱动”的管理后台：

- **后端执行引擎**：Yao（通过 DSL 文件定义模型/API/流程/调度；通过 `scripts/` 提供 TypeScript 业务处理）。
- **管理后台 UI**：以 AMIS（JSON UI）为主，另集成 Soybean-admin（静态资源在 `public/soy-admin/`）。
- **代码生成/辅助工具**：通过 `services/` 与 `scripts/template/`、`scripts/service/` 提供 AMIS 页面/TS 类型/服务代码生成能力。

核心入口与约定：
- 应用清单：`app.yao`（例如：启动脚本 `startup: "scripts.startup.run"`，菜单生成 `scripts.admin.menu_node.xgenMenu`）。
- **Process 命名规则**：`scripts/<path>.ts` 内 `export function Foo()` 可用 `yao run scripts.<path-with-dots>.Foo` 调用。
  - 例：`scripts/admin/menu_node.ts:59` 导出 `xgenMenu()` ⇒ `yao run scripts.admin.menu_node.xgenMenu`。

## 常用命令

### 运行 / 开发（本机直接跑 Yao）

```bash
# 启动（默认 5099；实际端口由 .env 中 YAO_PORT 决定）
yao start

# 执行数据库迁移（读取当前 .env 配置的数据库）
yao migrate

# 运行一个脚本 Process（例：生成菜单）
yao run scripts.admin.menu_node.xgenMenu
```

### 运行（Docker / SQLite 开发镜像）

```bash
# SQLite 开发容器（docker-compose.sqlite.yml 会把大量目录 bind-mount 到容器内）
docker compose -f docker-compose.sqlite.yml up -d
```

说明：容器入口脚本为 `init.sh`，会在首次启动时尝试 `yao migrate`，并在每次启动时执行 `yao run scripts.startup.run` 后再 `yao start`（见 `init.sh:35-42`）。

### Node/TypeScript 工具链（用于 lint / TS 脚本开发）

```bash
# 安装依赖
pnpm install
# 或 npm install

# Lint
npm run lint
npm run lint:fix
```

### 测试

- 仓库包含 Jest 配置：`jest.config.mjs`。
- 但 `package.json` 的 `scripts.test` 当前指向 `scripts/system/table.ts`，该文件在本仓库不存在（因此 `npm run test` 可能失败）。

如需运行 Jest（或在你补齐测试后）：

```bash
npx jest -c jest.config.mjs

# 运行单个测试文件
npx jest -c jest.config.mjs scripts/path/to/foo.test.ts

# 运行匹配用例名（Jest -t）
npx jest -c jest.config.mjs -t "name substring"
```

### 静态资源/插件下载（可选）

README 提到需要下载 AMIS JSSDK 与若干插件；仓库提供脚本：

```bash
bash download_jssdk.sh
bash download_plugin.sh
```

这些脚本会写入/覆盖 `public/` 下的目录（例如创建/更新 AMIS JSSDK、amis-editor、soy-admin 以及 `plugins/`）。

## 目录与分层（只写“看不出来的那部分”）

### 1) DSL 层：声明式定义（Yao 运行时加载）

- `models/**/*.mod.yao`：数据模型（表结构、字段、关系等）。
  - 常用：`yao migrate -n <modelID> [--reset]`（例如注释里常写在模型文件顶部：`models/system/api.mod.yao:2`）。
- `apis/**/*.http.yao`：HTTP 路由 → Process 映射（含 guard/in/out）。
  - 示例：`apis/proxy.http.yao:8-18` 把 `POST /call` 映射到 `scripts.debug.jsproxy.Server`。
- `flows/**/*.flow.yao`：Flow（通常是 DB Query/ETL 类流程）。
  - 示例：`flows/system/api_clean.flow.yao:1-14` 直接执行 SQL 清表。

### 2) 业务逻辑层：`scripts/`（TypeScript Processes）

- `scripts/startup.ts`：应用启动阶段逻辑（当前实现会在 SQLite 驱动时设置若干 PRAGMA，见 `scripts/startup.ts:29-43`）。
- `scripts/admin/**`：管理后台相关的业务 Processes（菜单、权限、页面等）。
- `scripts/amis/**`：AMIS JSON 页面/CRUD 生成与数据适配。
- `scripts/service/**`：偏“可复用服务/工具”型的脚本（例如模型代码生成、分页查询工具等）。

### 3) App Service：`services/`（给前端/Studio 调用的服务端点）

`services/*.ts` 提供“应用服务”方法（在代码注释里以 `/api/__yao/app/service/<service>` 形式调用，见 `services/schema.ts:77-102`）。

### 4) 前端静态资源：`public/`

当前仓库内可见：
- `public/soy-admin/`：Soybean-admin 静态页面（AMIS 作为 iframe/tab 集成，README 有说明）。

## SQLite 并发/锁（仓库特定注意点）

仓库内有专门为 SQLite 规避锁问题的处理：
- Docker 启动阶段：`init.sh` 每次启动都会尝试执行 `yao run scripts.startup.run`。
- 应用启动脚本：`scripts/startup.ts` 会在检测到 SQLite 驱动时设置 `journal_mode=WAL`、`busy_timeout`、`foreign_keys=ON` 等（失败不阻塞启动）。

写新脚本时的约束（来自 `AGENTS.md` 的工程约定）：
- 事务内只做数据库读写；不要把耗时逻辑/外部调用放进事务里。
- 尽量通过 Model API/Process 让引擎管理连接，减少长事务持锁。

## 已知“坑”与本仓库约束

- `AGENTS.md` 含有明显的敏感凭据（不应在代码改动/协作内容中引用；也不应扩散到文档/日志）。
- `app.sample.yao` 与 `app.yao` 的 hook 配置不一致（sample 使用 `scripts.hook.*`，而当前 `app.yao` 使用 `scripts.startup.run`）。改动启动/钩子逻辑时务必以实际运行的 `app.yao` 为准。

## 业务逻辑清单（logic/manifest.json）约束（必须遵守）

本仓库把 `logic/manifest.json` 视为“业务逻辑说明书”（自然语义），并通过 git hook + CI 强制保持与代码一致：

- 只要改动 `logic/watch.regex` 命中的目录/文件（apis/flows/models/scripts/services/...），就必须同步更新 `logic/manifest.json`
- 更新必须包含“语义内容变化”（例如模块/流程/规则/实体/数据模型/术语/变更记录等的真实修订）；仅改自动生成的 `code_index` 或 `project.updated_at` 不算
- `logic/manifest.json` 内的 `code_ref.file` 必须指向真实存在的仓库文件（否则提交/CI 直接失败）
- 禁止占位词（TODO/待补充/xxx 等），避免“看似有文档，实际没内容”

本地自检命令：

```bash
node tools/logic/verify-manifest.cjs
```
