# TASK-20250923-android-face

## 背景/目标
- 为安卓运行环境创建“人脸识别”分支版本：通过配置切换人脸服务地址，避免修改代码即可适配安卓设备/局域网环境。

## 范围/非目标
- 范围：后端脚本 `scripts/hv3/user/face.js` 地址来源配置化；文档与用例。
- 非目标：算法实现、前端 UI、数据库结构调整。

## 验收标准（G/W/T）
- Given 未设置任何环境变量；When 调用 `getFaceServiceUrl`；Then 返回 `http://<主柜IP>:7282`。
- Given 设置 `FACE_SERVICE_PORT=7200`；When 调用 `getFaceServiceUrl`；Then 返回 `http://<主柜IP>:7200`。
- Given 设置 `FACE_SERVICE_BASE_URL=http://10.0.2.2:7282`；When 调用 `getFaceServiceUrl`；Then 返回 `http://10.0.2.2:7282`。

## 风险与回退
- 风险：环境变量漏配导致请求失败；
- 回退：删除/还原 `.env` 中新增配置，逻辑将回退到主柜 IP 方案。

## 影响面
- 接口/配置：新增 `FACE_SERVICE_BASE_URL`、`FACE_SERVICE_PORT`；
- 日志/安全：无新增敏感信息；
- 性能：无影响。

## 执行记录
- 2025-09-23  CP0：创建任务与调查文档，规划改造
- 2025-09-23  CP1：实现 env 覆盖逻辑；补充 .env 注释

## 执行结果/验收
- 待验证

## 关联
- ISSUE-20250923-android-face

