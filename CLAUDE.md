# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 构建命令

```bash
# Yao 引擎命令 (需要 Yao 二进制文件)
yao start           # 启动服务器 (默认端口 5099)
yao migrate         # 运行数据库迁移

# Node.js 依赖
pnpm install        # 或 npm install

# 测试
npm run test        # 运行 Jest 测试
npm run lint        # ESLint 检查
npm run lint:fix    # ESLint 自动修复

# Docker 部署
docker-compose -f docker-compose.sqlite.yml up -d    # SQLite 开发环境
docker build -t yao-amis-admin .                     # 构建镜像
```

## 项目架构

**技术栈**: Yao 0.10.5 低代码引擎 + TypeScript + AMIS SDK

**模型驱动开发**:
- `models/` - 数据模型定义 (`.mod.yao`)
- `apis/` - HTTP API 端点 (`.http.yao`)
- `tables/` - 表格 UI 配置 (`.table.yao`)
- `forms/` - 表单 UI 配置

**业务逻辑层** (`scripts/`):
- `admin/` - 管理后台逻辑
- `amis/` - AMIS 集成
- `auth/` - 认证处理
- `neo/` - AI 代码生成助手
- `lib/` - 共享工具函数 (common.ts, proxy.ts, request.ts)
- `db_types/` - 数据库类型定义
- `db_services/` - 数据库服务抽象

**前端集成**:
- AMIS SDK - 低代码 JSON UI 渲染
- Soybean-Admin - Vue 管理框架 (`public/soy-admin/`)
- 内置 AMIS 编辑器 - 可视化页面配置

**AI 助手** (`assistants/`, `connectors/`):
- DeepSeek, Doubao, OpenAI 连接器
- Neo 助手 - 从提示词自动生成模型/API

## 环境配置

**数据库** (`.env`):
- SQLite (开发): `db/yao.db`
- 支持 MySQL/PostgreSQL (生产)

**服务器**:
- 默认端口: 5099
- 语言: zh-cn

**API 密钥**:
- `OPENAI_KEY` - OpenAI API
- `DEEPSEEK_KEY` - DeepSeek API
- `DOUBAO_KEY` - 字节跳动 Doubao API

**路径别名** (tsconfig.json):
- `@yao/*` → `.vscode/types/*`
- `@lib/*` → `scripts/lib/*`
- `@scripts/*` → `scripts/*`

**默认登录**: `xiang@iqka.com` / `A123456p+`
