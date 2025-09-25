# 现象、成因假设、验证方案、影响面、建议与风险

## 现象与上下文
- 现有后端脚本 `scripts/hv3/user/face.js` 将人脸服务地址硬编码为 `http://<主柜IP>:7282`，安卓端部署/调试时不便于切换目标服务。

## 成因假设
- 缺少统一的配置入口，导致在不同运行环境（安卓、PC、内网/外网）需要改动代码或数据库主柜信息。

## 验证方案
- 增加环境变量 `FACE_SERVICE_BASE_URL`（优先）与 `FACE_SERVICE_PORT`（次选），动态生成服务地址；
- 在 `.env` 配置不同值，调用 `scripts.hv3.user.face.getFaceServiceUrl` 观察返回；
- 未配置时仍按主柜 IP + 端口回退，兼容现状。

## 影响面
- 仅 `getFaceServiceUrl` 地址来源；其余接口（`/get_first_face`, `/CompareFaces`, `/Face_test/start-stream` 等）拼接方式不变；
- 不影响数据结构、模型与其它业务流程。

## 建议与风险
- 建议：安卓分支默认通过 `.env` 指定 `FACE_SERVICE_BASE_URL`，避免依赖主柜记录；
- 风险：环境变量配置错误将导致请求失败；已在逻辑中保留主柜回退以降低风险。

