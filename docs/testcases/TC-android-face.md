# 概述/范围
- 验证人脸服务地址在安卓分支下可通过环境变量灵活配置。

# 用例1：未配置环境变量
- 前置：不设置 FACE_SERVICE_BASE_URL、FACE_SERVICE_PORT
- 步骤：调用 scripts.hv3.user.face.getFaceServiceUrl
- 期望：返回 http://<主柜IP>:7282

# 用例2：仅配置端口
- 前置：设置 FACE_SERVICE_PORT=7200
- 步骤：调用 scripts.hv3.user.face.getFaceServiceUrl
- 期望：返回 http://<主柜IP>:7200

# 用例3：配置完整基础地址
- 前置：设置 FACE_SERVICE_BASE_URL=http://10.0.2.2:7282
- 步骤：调用 scripts.hv3.user.face.getFaceServiceUrl
- 期望：返回 http://10.0.2.2:7282

# 执行记录
- 2025-09-23：用例编写，待运行验证

