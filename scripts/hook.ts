import { Process } from '@yaoapps/client';

/**
 * 在应用启动时自动加载模型，这个特性需要修改版的yao才支持，非官方功能
 *
 * 功能调整：
 * https://github.com/wwsheng009/yao/commit/52366051044c49fb39f58caccee6a09736870d30
 *
 * yao程序下载：https://github.com/wwsheng009/yao/releases/tag/yao-0.10.4
 *
 * action: 'developement' | 'production' | 'load' | 'reload'
 */
export function startup(config: object, action: string) {
  // 生产环境才自动加载，开发环境，开发人员手动处理
  console.log('startup action:' + action);
  if (action == 'production') {
    initCheck();
    // console.log('config', config);
    console.log('启动-加载所有数据库模型到缓存');

    Process('scripts.system.model.importDBModelsToCache');

    //Process('scripts.app.email.client.checkEmailAccount');
  }
}
export function initCheck() {
  if (!Process('schemas.default.tableexists', 'ddic_model')) {
    console.log('初始化系统模型：ddic.model/ddic.model.column');
    Process('models.ddic.model.migrate');
    Process('models.ddic.model.column.migrate');
    // return;
  }
  //检查邮件配置
  if (!Process('schemas.default.tableexists', 'app_email_account')) {
    console.log('初始化邮件配置模型:app.email.client');
    Process('models.app.email.account.migrate');
  }
  if (!Process('schemas.default.tableexists', 'app_email_message')) {
    console.log('初始化邮件消息模型:app.email.message');
    Process('models.app.email.message.migrate');
  }

  if (!Process('schemas.default.tableexists', 'system_amis_page')) {
    console.log('初始化Amis页面配置表:system.amis.page');
    Process('models.system.amis.page.migrate');
  }
}

/**
 * only trigger when reloading,not trigger when first startup
 */
export function afterLoad(option: {
  action: string; //run | watch
  ignoredAfterLoad: boolean;
  reload: boolean;
}) {
  console.log('reloading:' + JSON.stringify(option));

  // importDBModelsToCache();
}

/**
 * trigger by yao migrate command
 * @param option
 */
export function afterMigrate(option: {
  force: boolean;
  reset: boolean;
  /**production | development */
  mode: string;
}) {
  console.log('afterMigrate:' + JSON.stringify(option));
  try {
    ensureBasicRoles();
    ensureAdminRoleBinding();
  } catch (e) {
    console.error('[afterMigrate] ensureBasicRoles failed:', e);
  }
}

/**
 * Ensure basic roles exist after migrate (idempotent)
 * Roles:
 *  1 管理员 (超级管理员)
 *  2 运维人员
 *  3 库管员
 *  4 医生/护士
 */
function ensureBasicRoles() {
  const seeds = [
    { id: 1, name: '管理员', desc: '超级管理员', status: true },
    { id: 2, name: '运维人员', desc: '运维人员', status: true },
    { id: 3, name: '库管员', desc: '库管理员', status: true },
    { id: 4, name: '医生/护士', desc: '医生/护士', status: true }
  ];

  for (const seed of seeds) {
    upsertRole(seed);
  }
  // 简要打印结果，便于排查
  try {
    const count = Process('models.admin.auth.role.Count', {});
    console.log(`[afterMigrate] admin_auth_role count: ${count}`);
  } catch (_) {}
}

function upsertRole(seed: { id: number; name: string; desc: string; status: boolean }) {
  // 优先按 id 查找
  let existing: any[] = [];
  try {
    existing = Process('models.admin.auth.role.Get', {
      wheres: [{ column: 'id', value: seed.id }],
      limit: 1
    });
  } catch (_) {}

  if (Array.isArray(existing) && existing.length > 0) {
    const row = existing[0];
    try {
      Process('models.admin.auth.role.Update', row.id, {
        name: seed.name,
        desc: seed.desc,
        status: seed.status
      });
      return;
    } catch (e) {
      console.error(`[ensureBasicRoles] update role id=${row.id} failed:`, e);
      return;
    }
  }

  // 其次按 name 查找（防止 id 变化）
  let byName: any[] = [];
  try {
    byName = Process('models.admin.auth.role.Get', {
      wheres: [{ column: 'name', value: seed.name }],
      limit: 1
    });
  } catch (_) {}

  if (Array.isArray(byName) && byName.length > 0) {
    const row = byName[0];
    try {
      Process('models.admin.auth.role.Update', row.id, {
        name: seed.name,
        desc: seed.desc,
        status: seed.status
      });
      return;
    } catch (e) {
      console.error(`[ensureBasicRoles] update role name=${seed.name} failed:`, e);
      return;
    }
  }

  // 都不存在，尝试创建；尽量带上固定 id，若底层不允许会忽略
  try {
    Process('models.admin.auth.role.Create', {
      id: seed.id,
      name: seed.name,
      desc: seed.desc,
      status: seed.status,
      permission: {}
    });
  } catch (e) {
    console.error(`[ensureBasicRoles] create role id=${seed.id} failed:`, e);
  }
}

/**
 * Ensure the default admin user(s) have roleID bound to 管理员 (id=1)
 * Idempotent: only updates when roleID is missing or not the admin role.
 */
function ensureAdminRoleBinding() {
  // resolve 管理员 role id
  let adminRoleId = 1;
  try {
    const byId = Process('models.admin.auth.role.Get', { wheres: [{ column: 'id', value: 1 }], limit: 1 });
    if (!byId || byId.length === 0) {
      const byName = Process('models.admin.auth.role.Get', { wheres: [{ column: 'name', value: '管理员' }], limit: 1 });
      if (Array.isArray(byName) && byName.length > 0) adminRoleId = byName[0].id;
    }
  } catch (_) {}

  // candidate users: id=1, type in ('super','admin')
  const candidates: any[] = [];
  try {
    const u1 = Process('models.admin.user.Get', { wheres: [{ column: 'id', value: 1 }], limit: 1 });
    if (Array.isArray(u1)) candidates.push(...u1);
  } catch (_) {}
  try {
    const supers = Process('models.admin.user.Get', { wheres: [{ column: 'type', value: 'super' }] });
    if (Array.isArray(supers)) candidates.push(...supers);
  } catch (_) {}
  try {
    const admins = Process('models.admin.user.Get', { wheres: [{ column: 'type', value: 'admin' }] });
    if (Array.isArray(admins)) candidates.push(...admins);
  } catch (_) {}

  // de-duplicate by id
  const seen = new Set();
  const uniq = candidates.filter((u) => (u && !seen.has(u.id) && seen.add(u.id)) || false);

  let updated = 0;
  for (const u of uniq) {
    if (!u) continue;
    if (u.roleID !== adminRoleId) {
      try {
        Process('models.admin.user.Update', u.id, { roleID: adminRoleId });
        updated++;
      } catch (e) {
        console.error(`[ensureAdminRoleBinding] update user ${u.id} roleID->${adminRoleId} failed:`, e);
      }
    }
  }
  if (updated > 0) {
    console.log(`[afterMigrate] bound ${updated} admin user(s) to roleID=${adminRoleId}`);
  }
}
