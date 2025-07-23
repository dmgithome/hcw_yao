function test_time() {
  const now = new Date();
  console.log("当前时间:", now.toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai'}));
  console.log("UTC 时间:", now.toISOString());
  console.log("时区偏移:", now.getTimezoneOffset());
  
  // 测试数据库时间
  const dbTime = Process("utils.now.Timestamp");
  console.log("数据库时间戳:", dbTime);
  console.log("数据库时间:", new Date(dbTime * 1000).toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai'}));
}