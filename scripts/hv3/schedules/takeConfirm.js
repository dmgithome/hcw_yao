//生成前一天的取用归还确认记录单
function Create() {
  try {
    // if (!Check()) {
    //   return;
    // }
    log.Info("生成前一天的取用归还确认记录单的时间到，开始执行定时任务");
    const today = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1); // 减去1天
    // 格式化日期为 YYYY-MM-DD 格式，用于数据库查询 conditio
    const year = yesterday.getFullYear();
    const month = String(yesterday.getMonth() + 1).padStart(2, "0"); // 月份补零
    const day = String(yesterday.getDate()).padStart(2, "0"); // 日期补零

    const yesterdayFormat = `${year}-${month}-${day}`;
    console.log("yesterdayFormat", yesterdayFormat);
    log.Info(
      `开始执行定时任务：生成前一天的取用归还确认记录[${yesterdayFormat}]`
    );
    console.log(`开始执行定时任务：生成前一天的操作确认[${yesterdayFormat}]`);
    //获取昨天的操作
    const objIds = Process("models.hv3.log.take_and_return_detail.Get", {
      wheres: [
        {
          column: "created_at",
          value: `${yesterdayFormat} 00:00:00`,
          op: "gt",
        },
        {
          column: "created_at",
          value: `${yesterdayFormat} 23:59:59`,
          op: "lt",
        },
      ],
      select: ["id"],
    });
    let ids = [];
    if (objIds.length > 0) {
      ids = objIds.map((obj) => obj.id);
    }
    //创建确认
    const updateobj = {
      takeTime: yesterdayFormat,
      consumeConsumables: ids,
    };
    console.log("创建操作确认记录",updateobj);
    log.Info(`创建操作确认记录,${JSON.stringify(updateobj)}`);
    const result = Process("models.hv3.log.TakeConfirm.Create", updateobj);
    console.log(`创建操作确认记录成功,id=${result}`);
    log.Info(`创建操作确认记录成功,id=${result}`);
  } catch (e) {
    log.Error("%v", "操作确认失败:" + e.message);
  }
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
