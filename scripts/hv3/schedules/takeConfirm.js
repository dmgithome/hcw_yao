// Use the site's business date directly. SQLite aggregates the complete ID
// set in one statement, without the Yao Get default page size or a read gap.
function Create() {
  const now = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  return createForBusinessDay(now);
}

function createForBusinessDay(now) {
  const today = String(now).slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("确认单业务日期无效");
  const db = new Query("default");
  db.Run({sql:{
    stmt:"INSERT INTO TakeConfirm(takeTime,consumeConsumables,created_at,updated_at) " +
      "SELECT date(?,'-1 day'),(SELECT json_group_array(id) FROM " +
      "(SELECT id FROM TakeAndReturnLogDetail WHERE created_at>=date(?,'-1 day')||' 00:00:00' " +
      "AND created_at<?||' 00:00:00' ORDER BY id)),?,? " +
      "WHERE NOT EXISTS(SELECT 1 FROM TakeConfirm WHERE date(takeTime)=date(?,'-1 day'))",
    args:[today,today,today,now,now,today]
  }});
  log.Info("%v","已核对前日取还确认单，业务日 "+today);
  return true;
}
//检查是否到了生成确认记录的时间
function Check() {
  const systemSetting = Process("models.hv3.setting.system.Get", {
    limit: 1,
  })[0];
  if (!systemSetting) {
    return false;
  }
  const previousDayTakeConfirm = systemSetting?.previousDayTakeConfirm;
  if (!previousDayTakeConfirm) {
    return false;
  }
  const lastUpdateTime = systemSetting?.takeOrReturnConfirmTime;
  if (!lastUpdateTime) {
    return false;
  }

  //03:00:00
  const arrTime = lastUpdateTime.split(":");
  if (arrTime.length > 1) {
    const hour = arrTime[0];
    const minute = arrTime[1];
    const now = new Date();
    const nowHour = now.getHours();
    const nowMinute = now.getMinutes();
    return (
      Number(nowHour) == Number(hour) && Number(nowMinute) == Number(minute)
    );
  }
  return false;
}
