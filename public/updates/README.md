# 内网应用升级与回退

Yao 将 `public/updates/<app>/` 映射为 `<服务器地址>/updates/<app>/`。这个目录可被终端直接读取，只放签名清单和对应的正式更新包。优先使用 HTTPS。签名能验证文件来源和完整性，无法阻止网络中断或旧清单被重放。

| 子目录及清单中的 app | 更新包 | 版本条件 |
| --- | --- | --- |
| `hcw_web_app` | Web 资源 ZIP，根目录含 index.html | `version` 高于当前资源版本，壳 APK 的 versionName 满足 `minNativeVersion` |
| `androidpc` | AndroidPC-Unified Release APK | `versionCode` 高于已安装版本 |
| `pda` | PDA Release APK | `versionCode` 高于已安装版本 |

## 已运行现场规则的 Yao

发布 App 只更新静态文件，保留 Yao 和现有数据库。无需重启后端、迁移模型、安装或删除触发器。使用 `legacy_spd_inbox`、`pda_apply_site_v1` 和 `legacy_apply_*` 的库沿用现场规则。若规则缺失或混入通用触发器，先核对部署版本与备份，不要执行文末通用迁移。

## 用户确认更新

1. 新版后台只检查签名清单。用户在登录页、首页或设置中点版本标识，查看当前版本、目标版本、发布时间、包大小和更新说明。
2. 出现「有新版本」后，可以「稍后处理」。点击「下载更新」后才下载包。校验成功后，Web 显示「待生效」，门禁与 PDA 显示「待安装」。
3. 结束当前业务。Web 由用户「确认空闲并重载」。门禁和 PDA 选择「确认安装」后再由安卓系统安装器确认，授权返回后可能需要再次确认。门禁不使用 Root 静默安装，PDA 有未确认补传单据时暂停安装。
4. 重新启动后核对实际版本，查看「已更新」和本版说明，确认配置、设备绑定与单据保留。下载完成或进入安装器只能说明操作进行到该步骤。

首次切换取决于旧版能力。部分旧 Web 启动时会预下载，仍需人工确认重载。没有内置匹配公钥或更新组件的旧程序，需要先通过可信渠道安装兼容的正式 APK。遇到旧 Debug 签名或证书冲突，应先保全配置和未补传数据、安排迁移，勿直接卸载。

## 在 GitHub Actions 构建和签名

三端正式包统一使用对应仓库的 GitHub Actions 构建和签名。构建成功后从该次运行的 Artifacts 取得产物，记录提交号和运行链接。构建不会更新内网服务器或终端，发布另行执行。

| 应用 | GitHub Actions 工作流 | 版本与产物 |
| --- | --- | --- |
| Web 热更新 | `hcw_web_app` 的 `build-ota-bundle.yml` | 默认使用 `package.json` 的三段版本号。取 ZIP 和同次生成的 `latest.json`，核对最低壳版本。 |
| 领还台安卓壳 | `hcw_web_app` 的 `build-android-apk.yml` | 在 `main` 手动选择 Release，填写递增的壳版本名和版本码。APK 内置的 Web 版本独立于壳版本。 |
| PDA、门禁 | `PDA`、`AndroidPC-Unified` 各自的 `build-apk.yml` | 推送 `main` 或手动选择 Release。取对应的 APK 和同次生成的 `latest.json`。 |

三个应用各自使用独立、固定的 RSA-3072 清单密钥。Web 壳和后续 OTA 使用同一公钥。已有客户端时沿用原密钥，不能每次发布时重新生成。以下命令仅供新应用首次初始化，在独立安全目录运行一次，最后一行输出公钥。

```sh
umask 077
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out update-signing.pem
openssl pkey -in update-signing.pem -pubout -outform DER | openssl base64 -A
```

- 每个仓库单独配置 Actions 变量 `UPDATE_PUBLIC_KEY`（单行 Base64 编码的 SPKI 公钥）和 Actions Secret `UPDATE_SIGNING_KEY`（配对的 PEM 私钥）。客户端只内置公钥。密钥缺失或不匹配时停止正式构建，禁止跳过验签。更换公钥前须安排可信的客户端换钥升级。
- PDA 和门禁的 Release 构建从各自仓库的 Actions Secret `HCW_INITIAL_API_URL` 读取首次安装的 API 地址，门禁还读取 `HCW_INITIAL_MQTT_URL`。地址会写入 APK，只能包含协议、主机和端口，不能携带账号或密码。应用优先使用设备上已保存的配置。
- APK 沿用各自原有的正式签名证书，配置 Secrets `RELEASE_KEYSTORE_BASE64`、`RELEASE_STORE_PASSWORD`、`RELEASE_KEY_ALIAS`、`RELEASE_KEY_PASSWORD`。清单签名与 APK 签名分别管理。禁止将私钥、密钥库或密码放入仓库或分发目录。
- Debug 仅用于测试，不能放入内网分发目录。Web 新版本使用三段数字，例如 `0.10.6`。每次发布使用唯一且递增的版本和文件名，同版本重新构建的文件不得覆盖已发布的包。

## 发布与验收

1. 从成功的构建中取得包和 `latest.json`。清单外层只有字符串 `payload` 和 `signature`。签名是对原始 payload 的 UTF-8 字节使用 SHA-256 和 RSA PKCS#1 v1.5 生成的 Base64 字符串。客户端验签后才解析 payload。不要手改或重新序列化其中的内容。
2. 核对 payload 中的 `app`、同目录文件名 `file`、字节数 `size`、小写十六进制 `sha256` 及版本。APK 的 `versionName`、`versionCode` 必须与包内一致，包名和证书必须与本机应用一致。Web 还需核对 `version` 和 `minNativeVersion`。三端均需检查 `notes`、`publishedAt` 和 `force: false`。
3. 先在隔离更新源检验正常升级、错误签名、包体篡改、断网重试、延后安装与配置继承。检查最低支持版本、原安装证书及本地未确认单据。
4. 发布前在站点外备份旧清单和文件摘要。先上传具有唯一文件名的更新包，从正式地址回读并比对字节数和摘要，再在同目录用临时文件原子替换 `latest.json`。保留仍有终端下载的旧包。
5. 从正式 URL 回读清单和包，复查签名、版本、说明、大小、SHA-256、整包 HTTP 200 及分段 HTTP 206。发布记录与终端安装记录分开保存。
6. 在指定终端空闲时试装，核对升级前后版本、网络与业务配置、设备状态和补传结果。确认业务读写正常后再扩大范围。

## 暂停与回退

先比对当前清单与发布记录，防止覆盖后续版本。撤下清单可暂停后续分发。新版在安装或重载前会重新核验，仍需检查旧版已下载的包、已交给系统安装器的任务和已安装版本。恢复旧清单无法让已安装版本降级。

要恢复原行为，从已验证的代码重建，保留验签和 v2 兼容性，使用高于所有已分发版本的版本号重新签名发布。APK 提高 `versionCode`，Web 提高资源 `version`。

## 附录　仅限未安装现场规则的通用库首次迁移

此节只适用于独立的后端首次迁移。现有现场规则库和日常 App 发布跳过本节。

1. 先在测试库演练迁移。现场暂停写入、停止所有旧后端实例并备份数据库、应用和配置。按操作人、时间、RFID 和单号核对旧 PDA 未确认的提交。旧后端可能已经入账且没有保存请求编号，切勿直接重发或清空队列。新版 PDA 会暂停旧提交，全部入账时选归档，确认完全未入账时选重发。部分入账或存疑时选稍后核对。
2. 先升级后端。确认 Yao 连接的是目标数据库，按部署流程执行增量模型迁移（`yao migrate`，生产库禁用 `--force`）。运行以下命令预装触发器。确认库存操作表使用 `pda_apply_operation_v2` 且不再有 `pda_apply_operation_v1`，再恢复服务。新旧后端不能同时写同一库。历史时间和重复单据需单独核对，此次升级只修正新记录。

   ```sh
   yao run scripts.hv3.stock.pda_operation.ensureInstalled
   yao run scripts.hv3.stock.inventory_scan.ensureInstalled
   ```

3. 核对反向代理原样转发以下 POST 路径，禁止重写到旧接口。用测试账号确认入库部分成功返回业务状态 207，取用、移库按同一请求编号重发只生成一份单据，盘点返回任务、批次及已确认标签。

   - `/api/stock/hasOrderInbound/v2`
   - `/api/stock/createTakeAndReturnLog/v2`
   - `/api/transfer/submit_from_pda/v2`
   - `/api/inventoryTask/submitScanBatch/v2`

4. 通过可信渠道安装带有对应公钥的正式 APK，包括 Web 原生壳，按本文的用户确认流程验收。已安装兼容壳的终端可单独升级 Web 资源。

后端需要回退时先停写，核对触发器、表结构及迁移后新增业务记录。使用与数据匹配的后端和迁移方案，保全新增记录后再切换，避免旧实例重建 v1 触发器。
