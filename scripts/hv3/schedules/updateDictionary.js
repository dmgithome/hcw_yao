//按系统设定更新字典，如果是全量更新，则不需要增量更新，否则增量更新
function update() {
  console.log("开始执行字典自动更新");
  try {
    if (IsFullUpdateTime()) {
      //全量更新
      return;
    }
    //增量更新
    IsIncrementTime();
  } catch (e) {
    console.log("字典自动更新执行中报错:" + e.message);
    log.Error("字典自动更新执行中报错:" + e.message);
  }
}
//检查是否到了全量更新的时候
function IsFullUpdateTime() {
  const systemSetting = Process("models.hv3.setting.system.Get", {
    limit: 1,
  })[0];
  if (!systemSetting) {
    return false;
  }
  const lastUpdateTime = systemSetting?.dictionaryTime;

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
    if (
      Number(nowHour) == Number(hour) &&
      Number(nowMinute) == Number(minute)
    ) {
      FullUpdate();
      return true;
    }
  }
  return false;
}
//检查是否到了增量更新的时候
function IsIncrementTime() {
  const systemSetting = Process("models.hv3.setting.system.Get", {
    limit: 1,
  })[0];
  if (!systemSetting) {
    return false;
  }
  const dictionaryInterval = systemSetting?.dictionaryInterval;

  if (!dictionaryInterval) {
    return false;
  }
  //获取上次更新消耗单的时间
  const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
    wheres: [{ column: "name", value: "lastupdatedirectorydate" }],
    limit: 1,
  })[0];

  let lastTime = sysconfigObj?.value;
  if (!lastTime) {
    //全量更新
    FullUpdate();
  } else {
    //判断当前时刻是否大于上次更新时间+间隔时间
   if(!isUpdateDate(lastTime,dictionaryInterval)) {
      console.log("没有到更新时间");
      return false;
    }
    console.log("到了下次更新的时间");
    //格式化时间
   lastTime= formatLastUpdateTime(lastTime); // 假设上次更新时间
    //执行增量更新
    IncrementUpdate(lastTime);
  }
  //记录消耗更新的时间
  const lastUpdateTime = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

  const sysconfigConsumeId = sysconfigObj?.id;
  if (sysconfigConsumeId) {
    Process("models.hv3.setting.sysconfig.save", {
      id: sysconfigConsumeId,
      value: lastUpdateTime,
    });
  } else {
    Process("models.hv3.setting.sysconfig.create", {
      name: "lastupdatedirectorydate",
      value: lastUpdateTime,
    });
  }
  return true;
}

function FullUpdate() {
  log.Info("开始执行字典全量更新");
  const result=Process("scripts.hv3.dictionary.all.syncGoodsFromSpd");
  if(!result || result.status!==200) throw new Error("字典同步未确认，保留进度");
  log.Info("开始执行字典全量更新完成");
}
function IncrementUpdate(startDate = null) {
  log.Info("开始执行字典增量更新");
  const result=Process("scripts.hv3.dictionary.all.syncGoodsFromSpd", startDate);
  if(!result || result.status!==200) throw new Error("字典同步未确认，保留进度");
  log.Info("开始执行字典增量更新完成");
}

//判断是否到达更新时间
function isUpdateDate(lastTime,Interval){
  const lastUpdate = new Date(lastTime); // 假设上次更新时间
  console.log("上次更新时间", lastUpdate);
  // 计算 "上次更新时间 + 间隔 分钟"
  const nextUpdateTime = new Date(
    lastUpdate.getTime() + Interval * 60000
  );
  console.log("下次更新时间", nextUpdateTime);
  const now = new Date(); // 当前时间
  console.log("时间", now, nextUpdateTime);
  if (now < nextUpdateTime) {
    return false;
  }
  return true;
}
//格式时间
function formatLastUpdateTime(lastTime) {
   //lastTime格式是2025-07-01 03:24:02 使用正则验证，就不需要转换，如果是2025-07-01T03:24:02.862Z，需要转换成2025-07-01 03:24:02格式
   if (!(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.test(lastTime))) {
    return formatUTCTimeToLocal(lastTime); // 由于是 UTC 时间，需要转换为本地时间
  }
  return lastTime;
}
//格式化时间，把UTC格式2025-07-01T03:24:02.862Z转换成本地时区2025-07-01 03:24:02格式，自动解析成 本地时区 的时间
function formatUTCTimeToLocal(utcTimeString) {
  const date = new Date(utcTimeString);

  // 获取本地时间的各个部分
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0"); // 0-11 → 补0
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");

  // 组合成 YYYY-MM-DD HH:mm:ss 格式
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}
function test() {
 // const now = "2025-07-01T03:24:02.862Z"; // 当前时间（本地时区）
  const now = "2025-07-01 03:24:02"; // 当前时间（本地时区）
  let startDate = formatLastUpdateTime(now);
 console.log("startDate:", startDate);
}
