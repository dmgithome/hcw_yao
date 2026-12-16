// 用户相关的法

// 创建/修改用户账号
function createUser(params) {
  try {
    //获取参数，如果添加，用户存在则启动用户即可。
    const existenabled = params.existenabled || false;

    // 参数预处理
  const payload = {
    ...params,
      // 字段映射
      roleID: params.role,
      faceID: params.faceId,
      // 处理可选参数
      ...(params.nfcID && { nfc: { connect: { user_id: params.nfcID } } }),
      ...(params.dictionaryManagementPermission && {
        dictionaryManagementPermission: params.dictionaryManagementPermission,
      }),
      ...(params.specifyCabinetID && {
        specifyCabinetID: params.specifyCabinetID,
      }),
  };
  // 科室选择支持就地新增：若未传 deptID 且传入 deptName，则查找或新建后赋值 deptID
  if (!payload.deptID && params.deptName) {
    const name = String(params.deptName).trim();
    if (name) {
      let existed = Process("models.admin.dept.Get", { wheres: [{ column: "name", value: name }] })[0];
      if (!existed) {
        existed = Process("models.admin.dept.Create", { name, status: true });
      }
      if (existed && (existed.id || typeof existed === 'number')) {
        payload.deptID = existed.id || existed;
      }
    }
  }
    console.log(payload);
    // 删除非模型字段
    delete payload.role;
    delete payload.nfcID;
    if (params.id) {
      var result = Process("models.admin.user.Update", params.id, payload);
      return Process("scripts.return.Success", result, "操作成功");
    } else {
      //注册

      //注册用户先查看此用户名是否存在，存在用变量existenbaled来判断是否启动用户。
      const existuser = Process("models.admin.user.Get", {
        wheres: [
          { column: "name", value: params.name },
        ]
      })[0]
      if (existuser) {
        if (existenabled) {
          const result = Process("models.admin.user.Update",
            existuser.id,
            {
              id: existuser.id,
              status: "enabled",
            });
          return Process("scripts.return.Success", result, "操作成功");

        } else {
          return Process("scripts.return.Success", "用户名已存在", "操作失败");
        }
      }
      else {
        const result = Process("models.admin.user.Create", payload);
        return Process("scripts.return.Success", result, "操作成功");
      }
    }

  } catch (e) {
    log.Error("创建用户账号失败: %v", e);
    // 增强唯一性约束错误处理
    const uniqueMatch = e.message.match(/UNIQUE constraint failed: ([\w.]+)/);
    const message = uniqueMatch
      ? `操作失败 ${uniqueMatch[1].split(".").pop() === "name"
        ? "用户名"
        : uniqueMatch[1].split(".").pop()
      } 已存在` // 提取字段名称
      : e.message.includes("validation")
        ? `参数验证失败: ${e.message.split(":")[1].trim()}`
        : `系统错误: ${e.message}`;

    return Process("scripts.return.Error", null, 400, message);
  }
}

// 仅用于列表展示。旧换卡接口写入过十进制明文，不能把它当作新的登录匹配方式。
function displayNfcCardNumber(stored) {
  if (typeof stored !== "string" || !stored) return null;
  // 读卡器上报的 32 位卡号转十进制后长度不固定，不能通过数字转换丢失前导零。
  if (/^[0-9]{1,10}$/.test(stored)) return stored;
  // 旧 SHA-1 摘要包含合法的 Base64 字符，但不能还原为原卡号。
  if (/^[a-f0-9]{40}$/i.test(stored) || stored.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(stored)) return null;
  try {
    const card = Process("encoding.base64.Decode", stored);
    if (typeof card !== "string" || !card.trim() || !/^[\x20-\x7e]+$/.test(card)) return null;
    return Process("encoding.base64.Encode", card) === stored ? card : null;
  } catch (_) {
    // 单条旧记录损坏时仍保留绑定 ID，允许管理员换卡，不影响其余用户。
    return null;
  }
}

// 获取用户账号列表
function getUserList(page, pagesize, name, dictionaryManagementPermission) {
  try {
    // 构建查询条件
    const query = {
      select: [
        "id",
        "type",
        "mobile",
        "name",
        "faceID",
        "veinID",
        "extra",
        "status",
        "deptID",
        "dictionaryManagementPermission",
        "specifyCabinetID",
      ],
      withs: {
        role: {
          query: {
            select: ["id", "name"],
          },
        },
        nfc: {
          query: {
            select: ["id", "userId", "cardNumber"],
          },
        },
        face: {
          query: {
            select: ["id", "userId", "face_img"],
          },
        },
        vein: {
          query: {
            select: ["id", "userId"],
          },
        },
        dept: {
          query: {
            select: ["id", "name"],
          },
        },
      },
      wheres: [
        { column: "status", value: "enabled" }, // 只查询启用状态的用户
      ],
    };

    // 添加筛选条件
    if (name && name !== "") {
      query.wheres.push({ column: "name", value: name, op: "match" });
    }
    if (
      dictionaryManagementPermission &&
      dictionaryManagementPermission !== ""
    ) {
      query.wheres.push({
        column: "dictionaryManagementPermission",
        value: dictionaryManagementPermission,
      });
    }

    // 执行分页查询
    const result = Process("models.admin.user.Paginate", query, page, pagesize);

    // 格式化返回数据
    const formattedData = {
      page: result.page,
      pagesize: result.pagesize,
      total: result.total,
      items: result.data.map((user) => ({
        ...user,
        faceId: user.faceID,
        nfcID: user.nfc?.user_id || null,
        role: { name: user.role?.name, id: user.role?.id },
        dept: { name: user.dept?.name },
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        nfc: {
          id: user.nfc?.id ?? null,
          cardNumber: displayNfcCardNumber(user.nfc?.cardNumber),
        }
      })),
    };

    return Process("scripts.return.Success", formattedData, "请求成功");
  } catch (e) {
    log.Error("%v", "获取用户列表失败:" + e);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}


// 清空用户账号列表，需要保留初始的管理员账号
function clearUserList() {
  try {
    // 权限校验（仅允许super/admin类型账号操作）
    const currentUser = Process("session.get", "user");
    if (!["super", "admin"].includes(currentUser?.type)) {
      throw new Error("权限不足，仅最高管理员可执行此操作");
    }

    // 保留id=1的账号，清空其他用户信息
    Process("models.admin.user.DestroyWhere", {
      wheres: [{ column: "id", op: "gt", value: 1 }],
    });

    // 清空关联表数据（保留user_id=1的记录）
    Process("models.hv3.face.detect.DestroyWhere", {});

    Process("models.hv3.nfc.nfc_card_recognition_data.DestroyWhere", {});
    Process("models.admin.user.Update", 1, {
      name: "管理员",
      type: "super",
      email: "xiang@iqka.com",
      mobile: null,
      password: "A123456p+",
      key: "8304925176",
      secret: "XMTdNRVigbgUiAPdiJCfaWgWcz2PaQXw",
      status: "enabled",
      deptID: 1,
      roleID: 1,
    });

    let _clearVeinRs = Process("scripts.hv3.user.vein.clearAllFingerprints");

    if (_clearVeinRs.status != 200) {
      console.log("清空指纹失败:", _clearVeinRs);
      return _clearVeinRs;
    }

    return Process("scripts.return.Success", null, "用户账号列表已清空");
  } catch (e) {
    log.Error("清空用户账号列表失败:", e);
    return Process("scripts.return.Error", null, 404, `异常:${e.message}`);
  }
}
function wzhtest() {
  console.log("测试数据");
  deleteUserById(1);
}
// 根据ID删除用户账号
function deleteUserById(params) {
  try {
    const id = params;
    // 参数校验
    if (!id) {
      return Process("scripts.return.Error", null, 400, "缺少用户ID参数");
    }

    // 获取当前登录用户信息
    const currentUserId = Process("session.get", "user_id");
    const currentUser = Process("models.admin.user.Find", currentUserId, {
      select: ["id", "type", "name", "roleID"],
      withs: {
        role: {
          query: {
            select: ["id", "name"],
          },
        },
      },
    });

    // 禁止删除管理员账号(id=1)
    if (id == 1) {
      return Process(
        "scripts.return.Error",
        null,
        403,
        "无法删除系统管理员账号"
      );
    }

    // 获取目标用户信息
    const targetUser = Process("models.admin.user.Find", id, {
      select: ["id", "name", "type"],
    });

    if (!targetUser) {
      return Process("scripts.return.Error", null, 404, "目标用户不存在");
    }

    // 权限验证：仅允许管理员操作
    if (
      !["super", "admin"].includes(currentUser.type) &&
      currentUser.roleID !== 1
    ) {
      return Process("scripts.return.Error", null, 403, "无权执行此操作");
    }

    // 禁止删除当前登录用户
    if (targetUser.id === 1 || targetUser.id === currentUserId) {
      return Process("scripts.return.Error", null, 403, "无法删除当前登录用户");
    }

    //新增逻辑：查看上架退库表和取用归还表中是否存在该用户的记录，如果存在则禁止删除，把status改为disabled
    const query = new Query("default");
    const shelfReturnRecords = query.First({
      sql: {
        stmt: `SELECT count(a.id) as inboundCount FROM inboundAndReturnDetail a 
                 LEFT JOIN inboundAndReturnOrder b ON b.id=a.inboundOutboundOrderID 
                 WHERE b.userID = ?`,
        args: [id],
      },
    });

    const takeReturnRecords = query.First({
      sql: {
        stmt: `SELECT count(a.id) as takereturnCount FROM TakeAndReturnLogDetail a 
                 LEFT JOIN TakeAndReturnLog b ON b.id=a.operationRecordId 
                 WHERE b.operatorId = ?`,
        args: [id],
      },
    });

    console.log("shelfReturnRecords", shelfReturnRecords);
    console.log("takeReturnRecords", takeReturnRecords);
    if (
      shelfReturnRecords.inboundCount > 0 ||
      takeReturnRecords.takereturnCount > 0
    ) {
      let res = Process("models.admin.user.update", id, {
        status: "disabled",
      });
      // 同时需要删除相关联的人脸和 veinID 信息
      Process("models.hv3.face.detect.DestroyWhere", {
        wheres: [{ column: "userId", value: id }],
      });

      Process("models.hv3.nfc.nfc_card_recognition_data.DestroyWhere", {
        wheres: [{ column: "userId", value: id }],
      });
      // 删除 veinID 信息
      Process("models.hv3.vein.vein.DestroyWhere", {
        wheres: [{ column: "userId", value: id }],
      });

      console.log("res", res);
      return Process(
        "scripts.return.Success",
        null,
        "用户在上架表或取用表中存在记录，无法直接删除用户，改变用户状态为失效处理"
      );
    }

    // 执行删除操作
    Process("models.admin.user.Destroy", id);

    // 同时需要删除相关联的人脸和 veinID 信息
    Process("models.hv3.face.detect.DestroyWhere", {
      wheres: [{ column: "userId", value: id }],
    });

    Process("models.hv3.nfc.nfc_card_recognition_data.DestroyWhere", {
      wheres: [{ column: "userId", value: id }],
    });
    // 删除 veinID 信息
    let _deleteVeinRs = Process(
      "scripts.hv3.user.vein.deleteFingerprintFeature",
      id
    );
    if (_deleteVeinRs.status != 200) {
      log.Error("删除用户 veinID 信息失败:", _deleteVeinRs);
    }

    return Process("scripts.return.Success", "用户删除成功", "操作成功");
  } catch (e) {
    log.Error("删除用户失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 修改密码
// 修改密码
function updatePassword(params) {
  try {
    // 参数校验
    if (!params.userID || !params.originalPassword || !params.newPassword) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    if (params.newPassword !== params.confirmNewPassword) {
      return Process(
        "scripts.return.Error",
        null,
        400,
        "新密码与确认密码不一致"
      );
    }

    // 获取用户信息
    const user = Process("models.admin.user.Find", params.userID, {
      select: ["id", "password"],
    });

    if (!user) {
      return Process("scripts.return.Error", null, 404, "用户不存在");
    }

    // 验证原密码（注意模型中的密码字段使用PASSWORD加密）
    const verify = Process(
      "utils.pwd.Verify",
      params.originalPassword,
      user.password
    );
    if (!verify) {
      return Process("scripts.return.Error", null, 404, "原始密码不正确");
    }

    // 更新密码（模型会自动处理密码加密）
    const updated = Process("models.admin.user.Update", params.userID, {
      password: params.newPassword,
    });

    return Process("scripts.return.Success", "修改成功", "请求成功");
  } catch (e) {
    log.Error("修改密码失败: %v", e);
    // 处理模型验证错误
    const message = e.message.includes("validation")
      ? `密码格式错误: ${e.message.split(":")[1]}`
      : `系统错误: ${e.message}`;
    return Process("scripts.return.Error", null, 404, message);
  }
}

// 重置密码
// 重置用户密码
function resetPassword(params) {
  try {
    const { targetUserId, operatorUserId } = params;

    // 参数校验
    if (!targetUserId || !operatorUserId) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    // 获取操作人权限
    const operator = Process("models.admin.user.Find", operatorUserId, {
      select: ["type", "roleID"],
    });

    if (!operator) {
      return Process("scripts.return.Error", null, 404, "操作人不存在");
    }

    // 权限验证（super/admin 或 roleID=1）
    const isAuthorized =
      ["super", "admin"].includes(operator.type) || operator.roleID === 1;
    if (!isAuthorized) {
      return Process("scripts.return.Error", null, 403, "无权执行此操作");
    }

    // 生成并设置默认密码（符合密码复杂度要求）
    const defaultPassword = "A123456p+"; // 包含大写字母、小写字母、数字、特殊字符

    // 更新目标用户密码
    Process("models.admin.user.Update", targetUserId, {
      password: defaultPassword,
    });

    return Process("scripts.return.Success", "密码重置成功", "请求成功");
  } catch (e) {
    log.Error("密码重置失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}

// 获取下拉选择框用户信息
function getUserSelectData() {
  try {
    // 查询有效用户列表（仅获取id和name）
    const users = Process("models.admin.user.Get", {
      select: ["id", "name"],
      wheres: [
        { column: "status", value: "enabled" }, // 只返回启用状态的用户
        {
          column: "type",
          op: "in",
          value: ["super", "admin", "staff", "user"],
        }, // 过滤掉系统账号
      ],
    });

    // 格式化为选择器需要的结构
    const options = users.map((user) => ({
      label: user.name,
      value: user.id,
    }));

    return Process(
      "scripts.return.Success",
      options,
      "获取用户下拉选择框信息成功"
    );
  } catch (e) {
    log.Error("%v", "获取用户下拉选择框信息:" + e.message);
    return Process(
      "scripts.return.Error",
      [],
      500,
      "服务器内部错误,错误信息:" + e.message
    );
  }
}

// 获取用户角色-下拉选择框信息
function getUserRoleSelectData() {
  try {
    const roles = Process("models.admin.auth.role.Get", {
      select: ["id", "name"],
    });
    // 格式化为选择器需要的结构
    const options = roles.map((role) => ({
      label: role.name,
      value: role.id,
    }));

    return Process(
      "scripts.return.Success",
      options,
      "获取用户角色下拉选择框信息成功"
    );
  } catch (e) {
    log.Error("%v", "获取用户角色下拉选择框信息:" + e.message);
    return Process(
      "scripts.return.Error",
      [],
      404,
      "服务器内部错误,错误信息:" + e.message
    );
  }
}

// 获取用户部门-下拉选择框信息
function getUserDeptSelectData() {
  try {
    const depts = Process("models.admin.dept.Get", {
      select: ["id", "name"],
    });
    // 格式化为选择器需要的结构
    const options = depts.map((dept) => ({
      label: dept.name,
      value: dept.id,
    }));

    return Process(
      "scripts.return.Success",
      options,
      "获取用户部门下拉选择框信息成功"
    );
  } catch (e) {
    log.Error("%v", "获取用户部门下拉选择框信息:" + e.message);
    return Process(
      "scripts.return.Error",
      [],
      404,
      "服务器内部错误,错误信息:" + e.message
    );
  }
}

function setLastLoginDate() {
  try {
    const date = Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");

    Process(
      "models.hv3.setting.sysconfig.updatewhere",
      {
        wheres: [{ column: "name", value: "lastlogindate" }],
      },
      {
        value: date,
      }
    );
    console.log("保存此次登录的时间成功");
    log.Info("保存此次登录的时间成功");
    return Process("scripts.return.Success", null, "操作成功");
  } catch (e) {
    log.Error(`保存此次登录的时间出错：${e.message}`);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function isFirstLogin() {
  try {
    const obj = Process("models.hv3.setting.sysconfig.get", {
      wheres: [{ column: "name", value: "lastlogindate" }],
    })[0];
    //获取value值，如果为空就返回true,否则对比值是否是今天，是返回false,否则返回true
    const value = obj ? obj.value : null;
    if (!value) {
      const data = {
        isFirstLogin: true,
      };
      return Process("scripts.return.Success", data, "操作成功");
    }
    const dt = new Date(value);
    const today = new Date();
    //判断是否是同一天
    let isFirstLogin = isSameDay(dt, today);
    const data = {
      isFirstLogin: !isFirstLogin,//如果是true,表示当前已经有人登录过，此次获取应该不是当天第一个登录，取反
    };
    return Process("scripts.return.Success", data, "操作成功");
  } catch (e) {
    log.Error("%v", "获取是否是当天第一个登录失败:" + e.message);
    return Process("scripts.return.Error", null, 500, `异常:${e.message}`);
  }
}
function isSameDay(date1, date2) {
  return (
    date1.getFullYear() === date2.getFullYear() &&
    date1.getMonth() === date2.getMonth() &&
    date1.getDate() === date2.getDate()
  );
}
function testtime() {
  const dt = new Date("2025-07-17 12:00:00");
  const today = new Date(Process("scripts.hv3.utils.time.testCurrentTimeInTimezone"));
  console.log("dt", dt);
  console.log("today", today);
  //判断是否是同一天
  let isFirstLogin = isSameDay(dt, today);
  console.log("isFirstLogin", isFirstLogin);


  const now = new Date();
  const nowHour = now.getHours();
  const nowMinute = now.getMinutes();

  console.log("当前时间：", nowHour, ":", nowMinute);


}
