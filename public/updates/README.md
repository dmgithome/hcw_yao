# 内网应用更新分发目录（Updates Center）

本目录通过 Yao 静态文件服务直接对外暴露为 `<hcw_yao_base_url>/updates/...`（手术室线上裸机路径为 `/home/hyky/hcw_yao/public/updates/`，Docker 场景则通过 `docker-compose.sqlite.yml` 挂载 `./public:/data/app/public`），**无需重启后端、无需互联网连接**即可向内网终端下发更新。

## 目录结构

```text
public/updates/
├── README.md
├── hcw_web_app/          # Vue + Capacitor 前端无感热更新包（OTA）
│   ├── latest.json
│   └── hcw_web_app-<version>.zip
├── androidpc/            # AndroidPC-Unified 内网自更新 APK
│   ├── latest.json
│   └── AndroidPC-Unified-<versionName>.apk
└── pda/                  # PDA 手持机内网自更新 APK
    ├── latest.json
    └── PDA-<versionName>.apk
```

## `latest.json` 统一协议

为兼容任意医院/内网网段，**`file` 仅填相对文件名**，客户端会自动基于本地已配置的 `hcw_yao` 服务器地址拼接下载地址：`<serverBaseUrl>/updates/<app>/<file>`。

### 1. `hcw_web_app/latest.json`（前端 OTA 热更新）

```json
{
  "app": "hcw_web_app",
  "version": "1.0.1",
  "file": "hcw_web_app-1.0.1.zip",
  "sha256": "<64位小写hex>",
  "size": 3145728,
  "minNativeVersion": "1.0",
  "force": false,
  "notes": "性能优化与问题修复",
  "publishedAt": "2026-12-11T00:00:00.000Z"
}
```

- `version`：语义化版本号（如 `1.0.1` 或 `1.0.1+20261211`），由构建脚本自动生成。
- `minNativeVersion`：要求壳 APK 的最低 `versionName`；若现场壳 APK 版本低于该值，客户端将跳过热更新并提示升级壳 APK。
- `force`：为 `true` 时下载完成后可引导立即刷新；默认 `false`（静默下载，下次重启生效或由用户点击立即生效）。

### 2. `androidpc/latest.json` 与 `pda/latest.json`（原生 APK 自更新）

```json
{
  "app": "androidpc",
  "versionCode": 2,
  "versionName": "1.0.1",
  "file": "AndroidPC-Unified-1.0.1.apk",
  "sha256": "<64位小写hex>",
  "size": 15728640,
  "force": false,
  "notes": "修复问题并优化稳定性",
  "publishedAt": "2026-12-11T00:00:00.000Z"
}
```

## 内网发版步骤

1. 在外网电脑从对应仓库的 GitHub Actions 页面下载本次构建产物（包含更新包 `.zip` / `.apk` 和自动生成的 `latest.json`）。
2. 将产物拷入内网 `hcw_yao` 服务器的对应子目录（如 `public/updates/hcw_web_app/`）：
   - **先拷入 `.zip` / `.apk` 包体文件**；
   - **最后覆盖 `latest.json`**（避免终端在包未拷完时读到新清单）。
3. 无需重启 `hcw_yao`，终端下次启动或点击“检查更新”即可自动拉取生效。
4. 如需回滚，只需把上一版 `latest.json` 覆盖回去即可。
