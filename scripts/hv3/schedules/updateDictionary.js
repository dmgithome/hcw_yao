// 按系统设定低频自动更新耗材字典：
// - 每日到达 dictionaryTime（如 02:00）时执行全量同步（tolerant 模式，补齐完整字段）；
// - 其余时间按 dictionaryInterval（默认 120 分钟）执行增量同步，仅后端定时任务触发。
const DEFAULT_DICTIONARY_INTERVAL_MINUTES = 120;
const INCREMENTAL_LOOKBACK_MINUTES = 5;

function update() {
  try {
    const systemSetting = Process("models.hv3.setting.system.Get", {
      limit: 1,
    })[0];
    if (!systemSetting) return;

    if (isFullUpdateTime(systemSetting)) {
      const startedAt = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
      FullUpdate();
      saveLastUpdateCursor(startedAt);
      return;
    }

    runIncrementIfDue(systemSetting);
  } catch (e) {
    log.Error("%v", "字典自动更新执行中报错: " + (e && e.message ? e.message : String(e)));
  }
}

function isFullUpdateTime(systemSetting) {
  const scheduled = systemSetting?.dictionaryTime;
  if (!scheduled || typeof scheduled !== "string") return false;
  const parts = scheduled.split(":");
  if (parts.length < 2) return false;
  const now = new Date();
  return Number(now.getHours()) === Number(parts[0]) && Number(now.getMinutes()) === Number(parts[1]);
}

function runIncrementIfDue(systemSetting) {
  const configured = Number(systemSetting?.dictionaryInterval);
  const intervalMinutes =
    Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_DICTIONARY_INTERVAL_MINUTES;

  const sysconfigObj = Process("models.hv3.setting.sysconfig.Get", {
    wheres: [{ column: "name", value: "lastupdatedirectorydate" }],
    limit: 1,
  })[0];

  const lastTime = sysconfigObj?.value;
  const startedAt = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

  if (!lastTime) {
    FullUpdate();
    saveLastUpdateCursor(startedAt, sysconfigObj?.id);
    return true;
  }

  if (!isUpdateDate(lastTime, intervalMinutes)) {
    return false;
  }

  const queryStart = buildIncrementalStartDate(lastTime);
  IncrementUpdate(queryStart);
  saveLastUpdateCursor(startedAt, sysconfigObj?.id);
  return true;
}

function saveLastUpdateCursor(timestamp, existingId) {
  let id = existingId;
  if (!id) {
    const row = Process("models.hv3.setting.sysconfig.Get", {
      wheres: [{ column: "name", value: "lastupdatedirectorydate" }],
      limit: 1,
    })[0];
    id = row?.id;
  }
  if (id) {
    Process("models.hv3.setting.sysconfig.save", {
      id,
      value: timestamp,
    });
  } else {
    Process("models.hv3.setting.sysconfig.create", {
      name: "lastupdatedirectorydate",
      value: timestamp,
    });
  }
}

function FullUpdate() {
  log.Info("%v", "开始执行耗材字典全量同步（tolerant模式）");
  const result = Process("scripts.hv3.dictionary.all.syncGoodsFromSpd", null, "tolerant");
  if (!result || (result.status !== 200 && result.status !== 207)) {
    throw new Error("全量字典同步失败：" + (result?.message || "未收到有效响应"));
  }
  log.Info("%v", "耗材字典全量同步完成: " + (result.message || ""));
}

function IncrementUpdate(startDate = null) {
  log.Info("%v", "开始执行耗材字典增量同步，startDate=" + startDate);
  const result = Process("scripts.hv3.dictionary.all.syncGoodsFromSpd", startDate, "tolerant");
  if (!result || (result.status !== 200 && result.status !== 207)) {
    throw new Error("增量字典同步失败：" + (result?.message || "未收到有效响应"));
  }
  log.Info("%v", "耗材字典增量同步完成: " + (result.message || ""));
}

function parseLocalDateTime(value) {
  const normalized = formatLastUpdateTime(value);
  return new Date(normalized.replace(" ", "T"));
}

function isUpdateDate(lastTime, intervalMinutes) {
  const lastUpdate = parseLocalDateTime(lastTime);
  if (!Number.isFinite(lastUpdate.getTime())) return true;
  const nextUpdateTime = new Date(lastUpdate.getTime() + intervalMinutes * 60000);
  return new Date() >= nextUpdateTime;
}

function buildIncrementalStartDate(lastTime) {
  const base = parseLocalDateTime(lastTime);
  if (!Number.isFinite(base.getTime())) return formatLastUpdateTime(lastTime);
  const lookback = new Date(base.getTime() - INCREMENTAL_LOOKBACK_MINUTES * 60000);
  return formatDateLocal(lookback);
}

function formatDateLocal(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

function formatLastUpdateTime(lastTime) {
  if (!/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.test(String(lastTime || ""))) {
    return formatUTCTimeToLocal(lastTime);
  }
  return String(lastTime).slice(0, 19);
}

function formatUTCTimeToLocal(utcTimeString) {
  return formatDateLocal(new Date(utcTimeString));
}
