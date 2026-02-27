/**
 * 时区问题诊断脚本
 * 运行: yao run scripts.hv3.admin.diagnose_timezone.run
 */

function run() {
  console.log('========== 时区诊断报告 ==========\n');

  // 1. JavaScript 运行时环境信息
  console.log('【1. JavaScript 运行时环境】');
  const now = new Date();
  console.log('new Date():', now.toString());
  console.log('new Date().toISOString():', now.toISOString());
  console.log('new Date().getTime():', now.getTime());
  console.log('new Date().getTimezoneOffset():', now.getTimezoneOffset(), '分钟');
  console.log('解释: getTimezoneOffset() 返回本地时区与UTC的差值，北京时间应该是 -480');
  console.log('');

  // 2. 各种获取时间的方法对比
  console.log('【2. 时间获取方法对比】');

  // 方法A: 直接用 getHours 等（依赖本地时区）
  const methodA = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  console.log('方法A (getHours等本地方法):', methodA);

  // 方法B: 用 getUTCHours 等（UTC时间）
  const methodB = `${now.getUTCFullYear()}-${pad(now.getUTCMonth()+1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
  console.log('方法B (getUTCHours等UTC方法):', methodB);

  // 方法C: 原来的 currentTimeInTimezone 逻辑
  const utcTime = now.getTime() + (now.getTimezoneOffset() * 60000);
  const targetTimeOld = new Date(utcTime + (480 * 60000));
  const methodC = `${targetTimeOld.getFullYear()}-${pad(targetTimeOld.getMonth()+1)}-${pad(targetTimeOld.getDate())} ${pad(targetTimeOld.getHours())}:${pad(targetTimeOld.getMinutes())}:${pad(targetTimeOld.getSeconds())}`;
  console.log('方法C (原currentTimeInTimezone逻辑):', methodC);

  // 方法D: 修复后的 currentTimeInTimezone 逻辑
  const targetTimeNew = new Date(now.getTime() + (480 * 60000));
  const methodD = `${targetTimeNew.getUTCFullYear()}-${pad(targetTimeNew.getUTCMonth()+1)}-${pad(targetTimeNew.getUTCDate())} ${pad(targetTimeNew.getUTCHours())}:${pad(targetTimeNew.getUTCMinutes())}:${pad(targetTimeNew.getUTCSeconds())}`;
  console.log('方法D (修复后逻辑，用getUTC*):', methodD);

  // 方法E: 调用实际的 testCurrentTimeInTimezone
  let methodE = '调用失败';
  try {
    methodE = Process('scripts.hv3.utils.time.testCurrentTimeInTimezone');
  } catch (e) {
    methodE = '错误: ' + e.message;
  }
  console.log('方法E (实际调用testCurrentTimeInTimezone):', methodE);
  console.log('');

  // 3. 判断哪个是正确的北京时间
  console.log('【3. 正确性判断】');
  console.log('当前 UTC 时间应该是:', methodB);
  console.log('当前北京时间应该是 UTC+8，即:', methodD);
  console.log('');

  // 4. 检查数据库中最近的记录
  console.log('【4. 数据库最近记录检查】');
  try {
    const query = new Query('default');

    // 检查 TakeAndReturnLog
    const logs = query.Get({
      sql: { stmt: 'SELECT id, openDoorTime, closeDoorTime, created_at FROM TakeAndReturnLog ORDER BY id DESC LIMIT 3', args: [] }
    });
    if (logs && logs.length > 0) {
      console.log('TakeAndReturnLog 最近3条:');
      logs.forEach(row => {
        console.log(`  ID=${row.id}, openDoorTime=${row.openDoorTime}, closeDoorTime=${row.closeDoorTime}, created_at=${row.created_at}`);
      });
    } else {
      console.log('TakeAndReturnLog: 无数据');
    }

    // 检查 inboundAndReturnOrder
    const orders = query.Get({
      sql: { stmt: 'SELECT id, time, created_at FROM inboundAndReturnOrder ORDER BY id DESC LIMIT 3', args: [] }
    });
    if (orders && orders.length > 0) {
      console.log('inboundAndReturnOrder 最近3条:');
      orders.forEach(row => {
        console.log(`  ID=${row.id}, time=${row.time}, created_at=${row.created_at}`);
      });
    } else {
      console.log('inboundAndReturnOrder: 无数据');
    }
  } catch (e) {
    console.log('数据库查询失败:', e.message);
  }

  console.log('\n========== 诊断完成 ==========');

  return {
    timezoneOffset: now.getTimezoneOffset(),
    methodA: methodA,
    methodB: methodB,
    methodC: methodC,
    methodD: methodD,
    methodE: methodE
  };
}

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}
