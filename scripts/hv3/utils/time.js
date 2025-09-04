// 时间相关的工具方法

// 生成当前时间：时间格式 2024-03-25 19:59:56
function currentTime() {
    // 使用单个Date对象避免多次创建导致的时间差
    let date = new Date();
    let year = date.getFullYear();
    let month = date.getMonth() + 1;
    let day = date.getDate();
    let hours = date.getHours();
    let minutes = date.getMinutes();
    let seconds = date.getSeconds();
    
    // 使用更简洁的方式补0
    month = month < 10 ? '0' + month : month;
    day = day < 10 ? '0' + day : day;
    hours = hours < 10 ? '0' + hours : hours;
    minutes = minutes < 10 ? '0' + minutes : minutes;
    seconds = seconds < 10 ? '0' + seconds : seconds;
    
    let time = `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    return time;
}

// 新增：获取指定时区的时间
function currentTimeInTimezone(timezoneOffset) {
    // timezoneOffset: 与UTC的时差（分钟），例如北京时间为UTC+8，即offset为480
    let date = new Date();
    let utcTime = date.getTime() + (date.getTimezoneOffset() * 60000);
    let targetTime = new Date(utcTime + (timezoneOffset * 60000));
    
    let year = targetTime.getFullYear();
    let month = targetTime.getMonth() + 1;
    let day = targetTime.getDate();
    let hours = targetTime.getHours();
    let minutes = targetTime.getMinutes();
    let seconds = targetTime.getSeconds();
    
    // 补0
    month = month < 10 ? '0' + month : month;
    day = day < 10 ? '0' + day : day;
    hours = hours < 10 ? '0' + hours : hours;
    minutes = minutes < 10 ? '0' + minutes : minutes;
    seconds = seconds < 10 ? '0' + seconds : seconds;
    
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// 新增：获取带毫秒的时间
function currentTimeWithMillis() {
    let date = new Date();
    let year = date.getFullYear();
    let month = date.getMonth() + 1;
    let day = date.getDate();
    let hours = date.getHours();
    let minutes = date.getMinutes();
    let seconds = date.getSeconds();
    let millis = date.getMilliseconds();
    
    // 补0
    month = month < 10 ? '0' + month : month;
    day = day < 10 ? '0' + day : day;
    hours = hours < 10 ? '0' + hours : hours;
    minutes = minutes < 10 ? '0' + minutes : minutes;
    seconds = seconds < 10 ? '0' + seconds : seconds;
    millis = millis < 10 ? '00' + millis : (millis < 100 ? '0' + millis : millis);
    
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${millis}`;
}

// 测试获取北京时间 currentTimeInTimezone 
// 北京时间： 2024-03-25 23:59:56    yao run scripts.hv3.utils.time.testCurrentTimeInTimezone
function testCurrentTimeInTimezone() {
    let beijingTime = currentTimeInTimezone(480); // UTC+8
    console.log("北京时间：", beijingTime);
    return beijingTime; // 返回当前时间字符串，方便在脚本中使用
}