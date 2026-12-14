# 内网应用升级与回退

Yao 将 `public/updates/<app>/` 映射为 `<服务器地址>/updates/<app>/`。这个目录可被终端直接读取，只放签名清单和对应的正式更新包。优先使用 HTTPS。签名能验证文件来源和完整性，无法阻止网络中断或旧清单被重放。

| 子目录及清单中的 app | 更新包 | 版本条件 |
| --- | --- | --- |
| `hcw_web_app` | Web 资源 ZIP，根目录含 index.html | `version` 高于当前资源版本，壳 APK 的 versionName 满足 `minNativeVersion` |
| `androidpc` | AndroidPC-Unified Release APK | `versionCode` 高于已安装版本 |
| `pda` | PDA Release APK | `versionCode` 高于已安装版本 |

## 首次切换到 v2 回执和签名更新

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

4. 通过可信的线下渠道安装内置公钥的三个正式 APK，包括 Web 原生壳。旧客户端无法识别新清单，新客户端拒绝未签名清单。比对包名、原有签名证书及递增版本号。遇到旧 Debug 签名或证书不一致时先保全本地数据并安排迁移，勿直接卸载。检查 Web 壳运行的确为新资源，核对门禁端静默更新开关，默认关闭，已有的显式设置会保留。

## 构建配置

每个应用在仓库外安全保存一对稳定的 RSA 密钥，Web 壳和后续 OTA 必须使用同一公钥。新建密钥时在独立的安全目录执行一次，最后一行输出公钥。

```sh
umask 077
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out update-signing.pem
openssl pkey -in update-signing.pem -pubout -outform DER | openssl base64 -A
```

- 在对应仓库的 Actions 变量 `UPDATE_PUBLIC_KEY` 中保存单行 Base64 编码的 SPKI 公钥，在 Secret `UPDATE_SIGNING_KEY` 中保存完整 PEM 私钥。更换公钥前须安排可信的客户端换钥升级。
- APK 沿用各自原有的正式签名证书，配置 Secrets `RELEASE_KEYSTORE_BASE64`、`RELEASE_STORE_PASSWORD`、`RELEASE_KEY_ALIAS`、`RELEASE_KEY_PASSWORD`。清单签名与 APK 签名分别管理。禁止将私钥、密钥库或密码放入仓库或分发目录。
- 正式发布选择 Release。Debug 仅用于测试，不能放入内网分发目录。Web 资源版本按数值分段比较，例如 `0.10.5+20261214.10` 高于 `0.10.5+20261214.9`。内置资源版本独立于壳版本。每次发布使用唯一且递增的版本和文件名。

## 发布与验收

1. 从成功的构建中取得包和 `latest.json`。清单外层只有字符串 `payload` 和 `signature`。签名是对原始 payload 的 UTF-8 字节使用 SHA-256 和 RSA PKCS#1 v1.5 生成的 Base64 字符串。客户端验签后才解析 payload。不要手改或重新序列化其中的内容。
2. 核对 payload 中的 `app`、同目录文件名 `file`、字节数 `size`、小写十六进制 `sha256` 及版本。APK 的 `versionName`、`versionCode` 必须与包内一致，包名和证书必须与本机应用一致。Web 还包含 `minNativeVersion` 和 `force`。
3. 先上传更新包并比对摘要，再在同目录用临时文件原子替换 `latest.json`。更新静态文件无需重启 Yao。保留仍有终端下载的旧包。
4. 先选测试终端验收。Web 重启后核对实际资源版本，APK 重新启动后核对系统已安装版本。门禁端静默安装以安装后核实的版本为准，不能凭命令已发出判定成功。确认业务读写正常后再扩大范围。

## 暂停与回退

撤下有问题的清单可暂停后续分发。恢复旧清单无法降级已安装版本，也无法撤销已下载并排队的更新。要恢复原行为，从已验证的代码重建，保留验签和 v2 兼容性，使用高于所有已分发版本的版本号重新签名发布。APK 必须提高 versionCode，Web 必须提高资源版本。

后端需要回退时先停写，核对触发器、表结构及迁移后新增业务记录。使用与数据匹配的后端和迁移方案，保全新增记录后再切换，避免旧实例重建 v1 触发器。
