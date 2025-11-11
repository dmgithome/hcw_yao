//系统相关的定时任务，每分钟执行一次
function sysTasks() {
  try {
    console.log("开始执行分钟定时任务");

    //1、自动申领
    Process("scripts.hv3.schedules.autoApply.timedApply", {});
    //2、库存预警

    //3、入库表和退货表的下载

    //4、字典的下拉

    //5、获取消耗单日志
    Process("scripts.hv3.schedules.consume.Get", {});
    //6、补偿应用最近10分钟内的消耗日志（确保“新增即应用”）
    Process("scripts.hv3.schedules.consume.ApplyPending", 10);
  } catch (e) {
    log.Error("分钟定时任务执行中报错:" + e.message);
  }
}
