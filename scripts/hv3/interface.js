//接口管理相关方法

// 新增接口
function createInterface(params) {
  try {
    // 参数校验
    const requiredFields = [
      "type",
      "interfaceChineseName",
      "interfaceName",
      "value",
      "status",
    ];
    const missingFields = requiredFields.filter((field) => !params[field]);

    if (missingFields.length > 0) {
      throw new Error(`缺少必要字段：${missingFields.join(", ")}`);
    }

    // 创建接口记录
    const result = Process("models.hv3.interface.interface.Create", params);

    // 返回标准化成功响应
    return Process("scripts.return.Success", "新增接口成功", "请求成功");
  } catch (e) {
    log.Error("%v", "创建接口失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `创建失败：${e.message}`);
  }
}

// 编辑接口
function updateInterface(params) {
  try {
    // 参数校验
    if (!params.list || !Array.isArray(params.list)) {
      throw new Error("请求参数格式错误，缺少list数组");
    }
    let flag = false; // 用于标记是否存在id为1的记录

    // 批量更新接口配置
    params.list.forEach((item) => {
      if (!item.id) {
        throw new Error("缺少必要字段：id");
      }
      let params = {
        type: item.type,
        interfaceChineseName: item.interfaceChineseName,
        interfaceName: item.interfaceName,
        value: item.value,
        status: item.id === 1 ? "enable" : item.status,
      };
      if (item.id === 1) {
        flag = true;
        params = {
          interfaceChineseName: item.interfaceChineseName,
          interfaceName: item.interfaceName,
          value: item.value,
        };
      }

      // 调用模型更新接口
      Process("models.hv3.interface.interface.Update", item.id, params);
    });

    // 返回标准化成功响应
    return Process(
      "scripts.return.Success",
      flag
        ? "修改成功,注:id为1的接口不支持修改接口使用状态和接口类型"
        : "编辑接口成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "编辑接口失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `编辑失败：${e.message}`);
  }
}

// 根据ID 删除接口信息
function deleteInterface(params) {
  try {
    // 参数校验
    if (!params.IDlist || !Array.isArray(params.IDlist)) {
      throw new Error("缺少必要参数：IDlist");
    }
    let flag = false; // 用于标记是否存在id为1的记录
    // 删除记录并统计成功数量
    let successCount = 0;
    params.IDlist.forEach((id) => {
      if (id === 1) flag = true;
      if (id && id !== 1) {
        Process("models.hv3.interface.interface.Destroy", id);
        successCount++;
      }
    });

    // 返回标准化响应
    if (flag) {
      return {
        status: 200,
        message: `请求成功`,
        data: `id为1的接口不支持删除操作`,
      };
    }
    return {
      status: 200,
      message: "请求成功",
      data: `删除 ${successCount} 条记录成功`,
    };
  } catch (e) {
    log.Error("%v", "删除接口失败:" + e.message);
    return Process("scripts.return.Error", null, 400, `删除失败：${e.message}`);
  }
}

// 修改接口信息状态
function enableOrDisableInterface(params) {
  try {
    if (!params.id || !params.status) {
      throw new Error("缺少必要参数：id");
    }
    let { id, status } = params;
    // 执行更新操作
    if (id === 1) {
      throw new Error("该接口不支持修改状态");
    }
    Process("models.hv3.interface.interface.Update", id, { status });
    // 返回标准化响应
    return Process(
      "scripts.return.Success",
      "修改接口信息状态成功",
      "请求成功"
    );
  } catch (e) {
    log.Error("%v", "修改接口信息状态失败:" + e.message);
    return Process(
      "scripts.return.Error",
      null,
      404,
      `修改接口信息状态失败:${e.message}`
    );
  }
}

// 获取接口信息列表
function getInterfaceList() {
  try {
    // 执行分页查询
    const data = Process("models.hv3.interface.interface.Get", {});
    // 返回标准化响应格式
    return Process("scripts.return.Success", data, "请求成功");
  } catch (e) {
    log.Error("%v", "获取接口列表失败:" + e.message);
    return Process(
      "scripts.return.Error",
      null,
      500,
      `获取接口列表失败:${e.message}`
    );
  }
}
function test(){
  getSpdUrlByName("所有仓库");
}
//按接口名称来获取系统设定的类型和spd接口对应的status和url地址
//返回结果：[spdType,status,path]
function getSpdUrlByName(name) {
  try {
    if(!name){
      throw new Exception("接口名称不能为空");
    }
    let status=true;
    let data = Process("models.hv3.interface.interface.Get", {
      wheres: [
        {
          column: "interfaceName",
          value: "spd地址",
        },
      ],
    })[0];
    if (!data) {
      throw new Exception("未找到对应的spd主地址");
    }
    let path=data.value;
if(data.status!=="enable"){
  status=false;
}
    data = Process("models.hv3.interface.interface.Get", {
      wheres: [
        {
          column: "interfaceName",
          value: name,
        },
      ],
    })[0];
    if (!data) {
      throw new Exception("未找到接口名称对应的地址");
    }
    //判断是否以/结尾，如果不是则加上/
    if(path.slice(-1)!=="/"&&data.value.slice(0,1)!=="/"){
      path+="/";
    }
    if(path.slice(-1)=="/"&&data.value.slice(0,1)=="/"){
      path=path.slice(0,-1);
    }
    path+=data.value;
    console.warn("url",path);

    if(data.status!=="enable"){
      status=false;
    }
    data = Process("models.hv3.setting.system.Get", {
    })[0];
    let spdtype=0;
    if(!data){
      spdtype=0;
    }else if(data.spdinterfaceType==1){
      spdtype=1;
    }else {
      spdtype=0;
    }
    return [spdtype,status,path];
  }
  catch (e) {
    log.Error("%v", "获取spd 地址接口失败:" + e.message);
    throw new Exception(`获取spd 地址接口失败:${e.message}`);
  }
}
// 获取spd 服务器地址接口
function getSpdUrl() {
  try {
    // 执行分页查询
    const data = Process("models.hv3.interface.interface.Get", {
      wheres: [
        {
          column: "type",
          value: "spdAddress",
        },
      ],
    });
    return data;
  } catch (e) {
    log.Error("%v", "获取spd 地址接口失败:" + e.message);
    return Process(
      "scripts.return.Error",
      null,
      500,
      `获取spd 地址接口失败:${e.message}`
    );
  }
}
