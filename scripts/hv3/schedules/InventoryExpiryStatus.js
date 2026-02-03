// 自动更新效期状态
function autoUpdate() {
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", {
      limit: 1,
    })[0];
    const lastUpdateTime = systemSetting?.expiryStatusTime;
    if (!lastUpdateTime) {
      return;
    }
    //03:00:00
    const arrTime = lastUpdateTime.split(":");
    if (arrTime.length > 1) {
      const hour = arrTime[0];
      const minute = arrTime[1];
      const now = new Date();
      const nowHour = now.getHours();
      const nowMinute = now.getMinutes();
      if (
        Number(nowHour) == Number(hour) &&
        Number(nowMinute) == Number(minute)
      ) {
        //触发
        log.Info("开始更新效期状态");
        console.log("开始更新效期状态");
        //更新效期状态
        Process("scripts.hv3.stock.stock.updateExpiryStatus", {});
        log.Info("更新效期状态完成");
        console.log("更新效期状态完成");
      }
    }
  } catch (e) {
    log.Error(`更新效期状态报错:${e.message}`);
    console.log("e:", e.message);
  }
}
