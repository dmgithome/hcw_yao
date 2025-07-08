var yao_amis = {
  loginUrl: "/amis-admin/login2.html",
  /**
   * 获取xgenToken的保存类型，与xgen保持一致
   * @returns
   */
  getTokenStorageType() {
    const storage = sessionStorage.getItem(`xgen:token_storage`);
    let stoarge_type = "sessionStorage";
    if (storage != null) {
      try {
        const o = JSON.parse(storage);
        if (o.value === "sessionStorage") {
          stoarge_type = "sessionStorage";
        }
      } catch (error) { }
    }
    return stoarge_type;
  },
  /**
   * xgen中的token保存位置，通常需要在页面加载时设置
   *
   * @param {string} type 保存类型 = sessionStorage或是localStorage
   */
  setTokenStorageType(typeIn) {
    const type = typeIn === "localStorage" ? "localStorage" : "sessionStorage";
    this.xgenSetStorage(`xgen:token_storage`, type, "sessionStorage");
  },

  /**
   * 保存xgen的设置，与xgen保持一致
   * @param {string} key key
   * @param {object} obj object
   * @param {string} storageIn
   */
  xgenSetStorage(key, obj, storageIn) {
    // 默认使用localStorage
    let storage =
      storageIn === "sessionStorage" ? sessionStorage : localStorage;
    let ty = "String";
    let value = obj;
    switch (typeof obj) {
      case "string":
        ty = "String";
        value = encodeURIComponent(obj);
        break;
      case "object":
        ty = "Object";
        if (Array.isArray(obj)) {
          ty = "Array";
        }
        break;
      case "number":
        ty = "Number";
        break;
      default:
        console.log("Error=========> Not Support Type:" + typeof obj);
        break;
    }

    storage.setItem(key, JSON.stringify({ type: ty, value: value }));
  },
  xgenGetStorage(key, storageIn) {
    let storage =
      storageIn === "sessionStorage" ? sessionStorage : localStorage;

    let s = storage.getItem(key);

    if (s != null && key.startsWith("xgen:")) {
      try {
        s = JSON.parse(s);
      } catch (error) { }
    }
    return s;
  },

  afterLogin(payload) {
    const token = encodeURIComponent(payload.token);

    let newDate = new Date();
    if (payload.expires_at) {
      newDate.setTime(payload.expires_at);
    } else {
      //newDate.setTime(newDate.getTime() + 24 * 60 * 60 * 1000);
      newDate.setTime(newDate.getTime() + 60 * 1000);
    }
    let _time = newDate.toGMTString();
    let expires = "expires=" + _time;
    document.cookie = `token=${token};${expires};path=/`;
    document.cookie = `username=${payload.user.name};${expires};path=/`;
    document.cookie = `email=${payload.user.email};${expires};path=/`;

    const tokenStoarageType = this.getTokenStorageType();

    this.xgenSetStorage("xgen:token", token, tokenStoarageType);
    this.xgenSetStorage("xgen:expires_at", _time, tokenStoarageType);
    this.xgenSetStorage("xgen:menus", payload.menus);
    this.xgenSetStorage("xgen:menu", payload.menus.items);
    this.xgenSetStorage("xgen:user", payload.user, "sessionStorage");

    this.xgenSetStorage("loginUserInfo", payload.user, "sessionStorage");

    if (payload.studio) {
      //studio

      if (payload.studio.expires_at) {
        newDate.setTime(payload.studio.expires_at * 1000);

      } else {
        //newDate.setTime(newDate.getTime() + 24 * 60 * 60 * 1000);
        newDate.setTime(newDate.getTime() + 60 * 1000);
      }
      expires = "expires=" + newDate.toGMTString();
      document.cookie = `studio=${encodeURIComponent(
        payload.studio.token
      )};${expires};path=/`;

      this.xgenSetStorage("xgen:studio", payload.studio, tokenStoarageType);
    }
  },

  /**
   * 注入全局变量，在系统登录时成功后会调用
   * payload,返回的报文值
   * response http请求响应
   * return yao_amis.login(payload,response,api,context)
   */
  login(payload, response, api, context) {
    let data = payload;
    if (data.data) {
      data = data.data;
    }
    if ("msg" in data && "status" in data && data.status != 0) {
      return data;
    }
    if ((response.status === 200 || response.status === 0) && payload) {
      this.afterLogin(data);
      if (this.reloadUrl) {
        console.log("reloadUrl:" + this.reloadUrl);
        window.location.href = this.reloadUrl;
        //window.location.href = loginUrl;
      }
      const client = mqtt.connect('ws://localhost:1882/mqtt');
      client.publish('table/logined', JSON.stringify({ status: 200, user: data.user, overTimeConsumptionNumber: data.overTimeConsumptionNumber }));
    }
    return {
      status: 0,
      msg: "登录成功",
      data: data,
    };
  },

  logout(toLogin) {
    document.cookie =
      "token" + "=; expires=Thu, 01 Jan 1970 00:00:01 GMT; path=/";
    document.cookie =
      "studio" + "=; expires=Thu, 01 Jan 1970 00:00:01 GMT; ; path=/";

    // localStorage.removeItem("xgen:token");
    sessionStorage.removeItem("xgen:token");
    sessionStorage.removeItem("loginUserInfo");
    this.xgenSetStorage("loginUserInfo", { "value": "", "type": "" }, "sessionStorage");

    if (toLogin) {
      window.location.href = loginUrl;
    }
  },

  getCookie(name) {
    const cookies = document.cookie.split(";");
    for (let i = 0; i < cookies.length; i++) {
      const cookie = cookies[i].trim();
      if (cookie.startsWith(name + "=")) {
        return cookie.substring(name.length + 1);
      }
    }
    return null;
  },

  setCookie(name, value, hours) {
    let expires = "";
    if (hours) {
      let date = new Date();
      //date.setTime(date.getTime() + hours * 60 * 60 * 1000);
      date.setTime(date.getTime() + hours * 60 * 1000);
      expires = "; expires=" + date.toUTCString();
    }
    document.cookie = name + "=" + (value || "") + expires + "; path=/";
  },
  deleteCookie(name) {
    document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:01 GMT;";
  },

  deleteToken(tokenIn) {
    const tokenName = tokenIn ? tokenIn : "token";
    sessionStorage.removeItem(`xgen:${tokenName}`);
    localStorage.getItem(`xgen:${tokenName}`);
    this.deleteCookie(tokenName);
  },
  getToken(tokenIn) {
    const tokenName = tokenIn ? tokenIn : "token";
    const stoarage_type = this.getTokenStorageType();

    let token = this.xgenGetStorage(`xgen:${tokenName}`, stoarage_type);
    let expiresAt = this.xgenGetStorage(`xgen:expires_at`, stoarage_type);
    if (token && expiresAt) {

      token = token.value;
      if (tokenName === "studio") {
        token = token.token;
      }

      const tokenExpirationTime = new Date(expiresAt.value).getTime();
      const currentTime = new Date().getTime();
      if (currentTime > tokenExpirationTime) {
        this.deleteToken(tokenName);
        window.location.href = this.loginUrl;
        return null;
      }

      this.setCookie(tokenName, token, 1);
    } else {
      this.deleteCookie(tokenName);
    }
    return token;
  }

  ,

  checkToken() {
    let token = this.getToken();

    if (!token) {
      window.location.href = this.loginUrl;
    }
  },

  checkStudioToken() {
    let token = this.getToken("studio");

    if (!token) {
      window.location.href = this.loginUrl;
    }
  },

  generateUniqueId() {
    const timestamp = Date.now().toString(36);
    const randomString = Math.random().toString(36).substr(2, 25);
    return `${timestamp}-${randomString}`;
  },

  getXgenUser() {
    //const tokenName = tokenIn ? tokenIn : "token";
    //onst stoarage_type = this.getTokenStorageType();

    //let xgenUser = this.xgenGetStorage("xgen:user", stoarage_type);    
    let xgenUser = localStorage.getItem(`xgen:user`);
    let jsonObj = JSON.parse(xgenUser);
    console.log("xgenUser:" + jsonObj);
    // if(xgenUser){
    //   xgenUser = xgenUser.value;
    // }
    let xgenUserObj = jsonObj.value;
    console.log("xgenUserObj:" + xgenUserObj);
    return xgenUserObj;
  },
};
