// 越权取用相关操作

function getOvertakeList(page, pagesize) {
  try {
    // 处理参数，若未传入则使用默认值
    const pageNum = parseInt(page) || 1;
    const pageSizeNum = parseInt(pagesize) || 10;

    // 调用模型方法进行分页查询
    const result = Process(
      "models.hv3.warning.overtake.Paginate",
      {
        wheres: [
          {
            column: "handlingMethod",
            value: null,
          },
        ],
        withs: {
          user: {
            query: {
              select: ["name"],
            },
          },
        },
      },
      pageNum,
      pageSizeNum
    );
    console.log("result", result);
    // 格式化返回结果
    const formattedResult = {
      page: result.page,
      pagesize: result.pagesize,
      total: result.total,
      items: result.data.map((item) => ({
        // 保留所有原有字段
        id: item.id,
        name: item.name,
        code: item.code,
        spec: item.spec,
        brand: item.brand,
        manufacturer: item.manufacturer,
        unit: item.unit || "",
        rfid: item.rfid,
        batch: item.batch,
        overtakeType: item.overtakeType,
        userID: item.userID,
        handlingMethod: item.handlingMethod,
        userName: item.user.name || "",
        takeReturnType: item.takeReturnType,
        user: item.user,
      })),
    };
    return Process(
      "scripts.return.Success",
      formattedResult,
      "获取越权取用预警列表成功"
    );
  } catch (e) {
    log.Error("获取越权取用预警列表失败: %v", e);
    return Process(
      "scripts.return.Error",
      e.message,
      500,
      `服务器内部错误: ${e.message}`
    );
  }
}

// 创建越权取用记录
function addOvertakeLog(params) {
  console.log("params", params);
  try {
    params.forEach((item) => {
      let _rs = Process("models.hv3.warning.overtake.Create", item);
    });
  } catch (e) {
    log.Error("%v", "创建越权取用记录失败:" + e.message);
    throw new Error("创建越权取用记录失败:" + e.message); // 抛出错误，以便上层捕获并处理
  }
}

//处理越权取用记录
function update(params) {
  try {
    const { id, handlingMethod } = params;

    if (!id || !handlingMethod) {
      return Process("scripts.return.Error", null, 400, "缺少必要参数");
    }

    // 调用模型更新方法
    const result = Process("models.hv3.warning.overtake.Update", id, {
      handlingMethod: handlingMethod,
    });

    return Process(
      "scripts.return.Success",
      "越权取用记录处理成功",
      "请求成功"
    );
  } catch (error) {
    log.Error("处理越权取用记录失败: %v", error);
    return Process("scripts.return.Error", null, 500, `异常: ${error.message}`);
  }
}
