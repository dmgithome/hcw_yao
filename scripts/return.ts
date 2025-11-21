// scripts.return.RSuccess
export function RSuccess(data, message: string) {
  let vmessage = message;
  if (!vmessage) {
    vmessage = '处理成功';
  }
  return {
    status: 0,
     message: vmessage,
    data: data
  };
}
// 显示成功消息
// scripts.return.RSuccessMessage
export function SuccessMessage(message: string) {
  let vmessage = message;
  if (!vmessage) {
    vmessage = '处理成功';
  }
  return {
    status: 0,
     message: vmessage,
    data: {}
  };
}
// scripts.return.RError "密码不正确","403","密码不正确"
export function RError(data, code: number, message: string) {
  let vcode = code;
  let vmessage = message;
  if (code == undefined) {
    vcode = -1;
  }
  if (message == undefined) {
    vmessage = 'error';
  }
  return {
    status: vcode,
     message: vmessage,
    data: data
  };
}

// scripts.return.ErrorMessage "403","密码不正确"
export function ErrorMessage(code: number, message: string) {
  let vcode = code;
  let vmessage = message;
  if (code == undefined) {
    vcode = -1;
  }
  if (message == undefined) {
    vmessage = 'error';
  }
  return {
    status: vcode,
     message: vmessage,
    data: {}
  };
}

//scripts.return.Success
export function Success(data, message) {
  let vmessage = message;
  if (!vmessage) {
    vmessage = "处理成功";
  }
  return {
    status: 200,
    message: vmessage,
    data: data,
  };
}


//scripts.return.Error "密码不正确","403","密码不正确"
export function Error(data, code, message) {
  let vcode = code;
  let vmessage = message;
  if (code == undefined) {
    vcode = -1;
  }
  if (message == undefined) {
    vmessage = "error";
  }
  if (data) {
    return {
      status: vcode,
      message: data,
      data: null,
    };
  }
  return {
    status: vcode,
    message: vmessage,
    data: data,
  };
}



// 第三方接口返回格式
// 成功 
/**
 * 
 * @param data 响应数据
 * @param message 响应信息
 * @returns
 */ 
export function ThirdSuccess(data:any, message:string) {
  let vmessage = message;
  if (!vmessage) {
    vmessage = "处理成功";
  }
  return {
    code: 0,
     message: vmessage,
    data: data,
  };
}

// 失败
/**
 * @param code 编码
 * @param message 错误信息
 * @param data 错误响应数据
 * @returns 
 */
export function ThirdError(code:number, message:string,data:any) {
  let vcode = code;
  let vmessage = message;
  if (code == undefined) {
    vcode = 400;
  }
  if (message == undefined) {
    vmessage = "处理失败";
  }
  if (data == undefined) {
    data = [];
  }
  return {
    code: vcode,
     message: vmessage,
    data: data,
  };
}
