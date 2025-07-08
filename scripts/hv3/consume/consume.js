function getConsumeList(params) {
  try {
    // 删除测试用的立即返回语句
    const lastTime = params.lastTime; // 上次更新时间，格式为 "2024-09-11";
console.log(lastTime);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(lastTime)){//判断日期格式是否是2024-05-02 格式，如果不是，就转换成2024-05-02 格式，使用正则表达式判断
      return Process(
        "scripts.return.Error",
        null,
        400,
        "日期格式不正确，请传入2025-08-02 格式的日期"
      );
    }
   //获取消耗单日志
   const consumableLog = Process(
    "scripts.hv3.connect_db.db.getConsumableLog",
    lastTime
  );
  data=consumableLog;
  console.log("消耗单日志:", consumableLog);
    return Process(
      "scripts.return.Success",
      data,
      "请求成功"
    );
  } catch (error) {
    console.log("查询消费记录失败:", error.message);
    return Process("scripts.return.Error", null, 500, `异常: ${error.message}`);
  }
}
