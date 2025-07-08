//自定义组件
let React = amisRequire("react");

// 自定义组件，props 中可以拿到配置中的所有参数，比如 props.label 是 'Name'
function CustomComponent(props) {
  let dom = React.useRef(null);
  React.useEffect(function () {
    // 从这里开始写自定义代码，dom.current 就是新创建的 dom 节点
    // 可以基于这个 dom 节点对接任意 JavaScript 框架，比如 jQuery/Vue 等
    dom.current.innerHTML = "custom";
    // 而 props 中能拿到这个
  });
  return React.createElement("div", {
    ref: dom,
  });
}
// 自定义组件，props 中可以拿到配置中的所有参数，比如 props.label 是 'Name'
// props.env 可以拿到env配置中的配置。
function CustomVueComponent(props) {
  let dom = React.useRef(null);
  React.useEffect(function () {
    // 从这里开始写自定义代码，dom.current 就是新创建的 dom 节点
    // 可以基于这个 dom 节点对接任意 JavaScript 框架，比如 jQuery/Vue 等

    const html = `
    <div>
    
    </div>
    `;
    dom.current.innerHTML = html;

    const { createApp, ref, onMounted, onBeforeUnmount } = Vue;

    const app = createApp({
      setup() {


        onMounted(() => {


        });

        onBeforeUnmount(() => {

        });

        return {

        };
      },
    });

    app.mount(dom.current);
  });
  return React.createElement("div", {
    ref: dom,
  });
}

// 自定义组件，props 中可以拿到配置中的所有参数，比如 props.label 是 'Name'
// props.env 可以拿到env配置中的配置。
function CustomSSEComponent(props) {
  let dom = React.useRef(null);
  React.useEffect(function () {
    // 从这里开始写自定义代码，dom.current 就是新创建的 dom 节点
    // 可以基于这个 dom 节点对接任意 JavaScript 框架，比如 jQuery/Vue 等

    const html = `
    <div>
      <input v-model="inputValue" type="text" placeholder="Enter something..." class="cxd-TextControl-input"/>
      <textarea>{{ message }}</textarea>
      <button @click="startSSE">Start SSE</button>
    </div>
    `;
    dom.current.innerHTML = html;

    const { createApp, ref, onBeforeUnmount } = Vue;

    const app = createApp({
      setup() {
        const message = ref("Waiting for server...");
        const inputValue = ref("");
        // Function to handle SSE
        function startSSE() {
          if (typeof EventSource === "undefined") {
            message.value = "SSE not supported by your browser.";
            return;
          }
          const neo_api = `/api/__yao/neo`;
          const sse = new EventSource(
            `${neo_api}?content=${encodeURIComponent(
              inputValue.value
            )}&token=${encodeURIComponent(yao_amis.getToken())}`
          ); // Use your server's SSE endpoint

          // const sse = new EventSource(props.env.context.SSE_ENDPOINT); // Use your server's SSE endpoint

          sse.onmessage = function (event) {
            // debugger;
            let data = event.data;
            if (data != null) {
              console.log(`data:${data}`);
              formated_data = JSON.parse(data);
              const { text, confirm, actions, done, command } = formated_data;
              if (done) {
              } else if (text) {
                message.value += text;
              }
            }
          };
          sse.onopen = () => {
            message.value = "";
          };
          sse.onerror = function (event) {
            // debugger;
            sse.close();
            // message.value = "Disconnected from SSE.";
          };
          // Cleanup on component unmount
        }
        onBeforeUnmount(() => {
          // sse.close();
        });
        return {
          message,
          inputValue,
          startSSE,
        };
      },
    });

    app.mount(dom.current);
  });
  return React.createElement("div", {
    ref: dom,
  });
}
// 自定义MQTT组件,用于接收RFID标签数据
function CustomVueMqttComponent(props) {
  let dom = React.useRef(null);
  let app = React.useRef(null);

  //    
  React.useEffect(function () {
    const html = `
      <div class="action-bar">
        <button class="confirm-btn" @click="confirmUsage">确认领用</button>
       <div>
         <div class="scan-input" style="display:inline-block; margin-right:10px;">
          <input v-model="scanInput" @keyup.enter="handleScan" placeholder="扫描标签">
          <button @click="clearScan">清空</button>
        </div>
       
       </div>
      </div>
      <div v-if="notStock.length>0">  下述标签无法领用，因为该标签未入库！</div>
      <div class="not-stock-list" v-if="notStock.length>0">
      
        <label class="not-stock-label" v-for="item in notStock" :key="item">{{item}}</label>
      </div>

      <div>
        <button v-if="invalidTags.length > 0" @click="openDialog" style="font-size: 16px;padding: 10px 15px;background-color: #1890ff;color: #fff;border: none;border-radius: 4px;cursor: pointer;margin-bottom: 10px;margin-right: 10px;">盘点耗材信息详情</button>
         <button v-if="invalidTags.length > 0" class="clear-list-btn" @click="clearList"  style="margin-right:10px;">清空列表</button>
        <label class="item-count" style="font-size: 16px;">一共有 <span style="color: #1890ff;font-size: 20px;margin:0px 5px;">{{ invalidTags.length }}</span> 个耗材</label>
      </div>

      <div v-if="showDialog" class="dialog-overlay">
        <div class="dialog">
          <h3>盘点耗材信息详情</h3>
          <table class="dialog-table inventory-table" >
            <thead class="dialog-table-header">
              <tr>
                <th>院内码</th>
                <th>商品名称</th>
                <th>耗材子码</th>
                <th>规格型号</th>
                <th>品牌</th>
                <th>生产厂家</th>
                <th>生产日期</th>
                <th>截止日期</th>
                <th>批号</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in invalidTags" :key="item.id">
                <td>{{ item.rfid }}</td>
                <td>{{ item.name }}</td>
                <td>{{ item.code }}</td>
                <td>{{ item.spec }}</td>
                <td>{{ item.brand }}</td>
                <td>{{item.manufacturer}}</td>
                <td>{{item.productionDate}}</td>
                <td>{{item.expiryDate}}</td>
                <td>{{item.batch}}</td>
              </tr>
            </tbody>
          </table>
          <button @click="closeDialog" class="close-btn">返回</button>
        </div>
      </div>

      <div class="inventory-table-container ">
        <table class="inventory-table">
          <thead class="inventory-table-header">
            <tr>
              <th>院内码</th>
              <th>商品名称</th>
              <th>耗材子码</th>
              <th>规格型号</th>
              <th>品牌</th>
              <th>操作</th>
              <th>标记</th>
            </tr>
          </thead>
          <tbody class="inventory-table-body">
            <tr v-if="invalidTags.length === 0">
              <td colspan="7" class="no-data">暂无数据</td>
            </tr>
            <tr v-for="item in invalidTags" :key="item.id">
              <td>{{ item.rfid }}</td>
              <td>{{ item.name }}</td>
              <td>{{ item.code }}</td>
              <td>{{ item.spec }}</td>
              <td>{{ item.brand }}</td>
              <td>
                <button class="remove-btn" style="font-size: 16px;" @click="removeItem(item.id,item.rfid)">移除</button>
              </td>
              <td><button class="mark-btn" style="font-size: 16px;" @click="missingReading(item.id)">漏读</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    `;
    dom.current.innerHTML = html;

    const { createApp, ref, onMounted, onBeforeUnmount, toRefs, watch } = Vue;

    // 如果已经存在应用实例，先卸载它
    if (app.current) {
      app.current.unmount();
    }

    app.current = createApp({
      setup() {

        const scanInput = ref('');
        const invalidTags = ref([]);
        const inventoryItems = ref([]);
        const notStock = ref([]);
        const showDialog = ref(false);
        const token = ref(yao_amis.getToken());

        const client = mqtt.connect('ws://localhost:1882/mqtt');


        function connectMqtt() {
          client.on('connect', () => {
            // table/rfid/gpi
            client.subscribe('table/#', (err) => {
              if (!err) {
                console.log('订阅成功');
              }
            });
          });
          // let topic ='table/rfid/gpi'

          client.on('message', async (topic, message) => {

            const data = JSON.parse(message.toString());
            if (data.event === 'GpiStart' && data.GpiPort === 1 && data.Level === "high") {
              // 红外激活盘点
              if (!yao_amis.getToken()) {
                // 判断是否使用红外激活盘点
                if (systemSettings.isOpenInfraredNFC) {
                  // 使用 
                  startNFCLoginTimer()
                }

              }

              if (yao_amis.getToken() && systemSettings.isOpenInfrared && !isChecking) {
                startChecking();
                stopCheckingTimer();
              }

            }

            else if (data.event === 'GpiOver' && data.GpiPort === 1 && data.Level === "low") {
              console.log('红外感应到人离开！');
              // 当用户未登录时，离开即停止，登录时，则账号退登才停止
              if (!yao_amis.getToken()) {
                closeNFCLoginTimer();
              }

              if ('speechSynthesis' in window) {
                speechSynthesis.cancel(); // 取消当前的语音播报
              }

            }

            else if (data.status === 200 && data.user) {
              invalidTags.value = [];
              inventoryItems.value = [];
              notStock.value = []
            }

            if (data.EPC) {
              data.EPC = data.EPC.substring(0, 18);

              const existingItem = inventoryItems.value.find(item => item.consumableCode === data.EPC);
              if (!existingItem) {
                inventoryItems.value.unshift({ consumableCode: data.EPC })
                try {

                  const response = await axios.get(`/api/room/table/internalcode/search_rfid?EPC=${data.EPC}`);
                  if (response.status !== 200) {
                    return;
                  }
                  if (response.data.status === 0 && response.data.data) {
                    let isExist = invalidTags.value.find(item => item.rfid === response.data.data.rfid)
                    if (!isExist) {
                      window.playAudio()
                      invalidTags.value.unshift(response.data.data);
                    }

                    return;
                  } else if (!response.data.data) {
                    if (!notStock.value.includes(data.EPC)) {
                      notStock.value.push(data.EPC);
                      window.playAudio('请先入库')
                    }
                  }
                } catch (error) {
                  console.error('获取耗材信息失败:', error);
                }
              }
            }

          });
        }



        async function handleScan() {
          // 先发送请求
          if (scanInput.value.trim()) {
            try {
              const response = await axios.get(`/api/room/table/internalcode/search_rfid?EPC=${scanInput.value.trim()}`);

              if (response.data.status !== 0) {
                props.env.notify('error', '获取耗材信息失败');
                let _isExist = notStock.value.find(item => item === scanInput.value.trim())

                if (!_isExist) {
                  notStock.value.push(scanInput.value);
                }
                scanInput.value = '';
                return;
              }
              if (response.data.status === 0 && response.data.data) {
                let isExist = invalidTags.value.find(item => item.rfid === response.data.data.rfid)
                if (!isExist) {
                  window.playAudio();
                  invalidTags.value.unshift(response.data.data);
                  inventoryItems.value.unshift({ consumableCode: data.EPC })
                }

                scanInput.value = '';
                return;
              } else if (!response.data.data) {
                // 去重
                let _isExist = notStock.value.find(item => item === scanInput.value.trim())
                if (!_isExist) {
                  notStock.value.push(scanInput.value);
                }

                scanInput.value = '';
              }

            } catch (error) {
              console.error('扫描处理失败:', error);
              scanInput.value = '';
            }
          }
        }

        function clearScan() {
          scanInput.value = '';
        }


        // 确认领用
        function confirmUsage() {
          if (yao_amis.getToken()) {
            let user = JSON.parse(sessionStorage.getItem('xgen:user')).value;

            fetch('/api/room/table/rfid/infrared_outbound', {
              method: 'post',
              headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Mode': 'cors', 'Authorization': 'Bearer ' + token, 'Cookie': token },
              body: JSON.stringify({
                'list': invalidTags.value,
                'operator_id': user.id,
                'operator_name': user.name,
              })
            }).then(response => {

              return response.json();
            }).then(data => {

              if (data.status !== 0) {
                window.playAudio('领用失败')
                props.env.notify('error', data.msg);
                return;
              }
              props.env.notify('success', '执行成功');
              window.playAudio('领用成功')
              inventoryItems.value = [];

              invalidTags.value = []
            })

          } else {
            // console.log("token is null");
            // alert("请先登录!");
            const dialog_login = loginDialog();

            props.onAction(
              event,
              {
                type: 'action',
                label: '弹个框',
                ...dialog_login
              },
              {} // 这是 data
            );
          }

        }

        function removeItem(id, rfid) {

          inventoryItems.value = inventoryItems.value.filter(item => item.consumableCode !== rfid);
          invalidTags.value = invalidTags.value.filter(item => item.id !== id)

        }

        function missingReading(id) {
          invalidTags.value.forEach((item, index) => {

            if (item.id === id) {
              invalidTags.value[index]['exception'] = '漏读'
            }

          });

        }

        function clearList() {
          notStock.value = []
          inventoryItems.value = [];
          invalidTags.value = []
        }

        function openDialog() {
          showDialog.value = true;
        }

        function closeDialog() {
          showDialog.value = false;
        }



        // 扫码枪禁止激活软件盘
        function handleBarcodeInput(event) {
          if (!yao_amis.getToken()) {
            console.log("请先登录");
            // window.playAudio("请先登录");
            return;
          }

          const activeElement = document.activeElement;

          // 如果当前焦点在输入框上且是用户手动点击的，则不处理,让用户正常输入，激活软键盘

          if (activeElement.tagName === 'INPUT' && activeElement.id === 'returnscanInput' && event.isTrusted) {

            return;
          }
          // 防止其他情况下的软键盘弹出
          event.preventDefault();
          // 如果是回车键，表示扫码结束
          if (event.key === 'Enter') {
            handleScan();
            return;
          }

          // 累积扫码内容
          scanInput.value += event.key;


        }

        onMounted(async () => {
          connectMqtt();
          inventoryItems.value = []
          notStock.value = []
          invalidTags.value = []

          // 添加键盘事件监听器
          document.addEventListener('keydown', handleBarcodeInput);

          // 为输入框添加点击事件，允许手动输入
          const inputElement = document.getElementById('returnscanInput');
          if (inputElement) {
            inputElement.addEventListener('click', (e) => {
              e.target.readOnly = false;
            });
            // 默认设置为只读，防止软键盘弹出
            inputElement.readOnly = true;
          }

        });

        onBeforeUnmount(() => {
          if (client) {
            client.end();
          }
          // 移除键盘事件监听器
          document.removeEventListener('keydown', handleBarcodeInput);
        });

        return {
          scanInput,
          invalidTags,
          inventoryItems,
          notStock,
          showDialog,
          handleScan,
          clearScan,
          confirmUsage,
          removeItem,
          clearList,
          openDialog,
          closeDialog,
          missingReading,
        };
      }
    });

    // 添加样式
    const style = document.createElement('style');
    style.textContent = `
      .receive-view {
        padding: 20px;
      }
      .action-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 20px;
      }
      .confirm-btn {
        padding: 15px 25px;
        background-color: #1890ff;
        color: white;
        border: none;
        border-radius: 8px!important;
        cursor: pointer;
        font-size: 1.8rem!important;
      }
      .scan-input {
        display: flex;
        align-items: center;
      }
      .scan-input input {
        margin-right: 10px;
        padding: 8px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
      }
      .scan-input button {
        padding: 8px 15px;
        background-color: #f0f0f0;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        cursor: pointer;
      }
      .item-count {
        margin-bottom: 10px;
      }
      .inventory-table-container {
        width: 100%;
        overflow-x: auto;
      }
      .inventory-table {
        width: 100%;
        border-collapse: collapse;
        border-radius: 5px;
      }
      .inventory-table th, .inventory-table td {
        border: 1px solid #d9d9d966;
        padding: 12px;
        text-align: left;
        border-radius: 5px;
        font-size: 20px;
      }
      .inventory-table th {
        font-weight: 500;
        font-size: 20px;
        background-color: #f7f8fa;
        color: #151b26;
        border: 0px;
        border-radius: 5px;
      }
      .no-data {
        text-align: center;
        color: #999;
      }
      .clear-list-btn {
        padding: 10px 20px;
        background-color: #ff4d4f;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        margin-left: 10px;
      }
      .remove-btn {
        padding: 7px 15px;
        border-radius: 5px;
        background-color: #f23d3d;
        color: #fff;
        border: 0px;
      }
      .mark-btn {
        padding: 7px 15px;
        border-radius: 5px;
        background-color: #2468f2;
        color: #fff;
        border: 0px;
      }
      .not-stock-list {
        display: flex;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .not-stock-label {
       font-size: 18px;
       background-color: #f9fafb;
       color: #f38826;
       margin: 4px 10px;
       padding: 4px 5px;
       border-radius: 5px;
      }
      .dialog-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        display: flex;
        justify-content: center;
        align-items: center;
      }
      .dialog {
        position: relative; /* 使子元素可以绝对定位 */
        background-color: white;
        padding: 20px;
        border-radius: 8px;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
        width: 80%;
        height: 80%;
        overflow-y: auto; /* 允许内容滚动 */
      }
      .dialog-table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 20px;
      }
      .dialog-table th, .dialog-table td {
        font-weight: 400;
        color: #374151;
        border: 0px;
        text-align: center;
      }
      .dialog-table th {
        background-color: #f7f8fa;
        // font-weight: bold;
      }
      .close-btn {
        position: absolute;
        top: 10px;
        right: 10px;
        padding: 10px 18px;
        background-color: #1890ff;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        font-size:18px !important;
      }
    `;
    document.head.appendChild(style);

    app.current.mount(dom.current);

    // 清理函数
    return () => {
      if (app.current) {
        app.current.unmount();
      }
      if (style.parentNode) {
        style.parentNode.removeChild(style);
      }
    };
  }, []); // 空数组作为依赖，确保效果只运行一次

  return React.createElement("div", {
    ref: dom,
  });
}

function CustomVueReturnComponent(props) {
  let dom = React.useRef(null);
  let app = React.useRef(null);

  React.useEffect(function () {
    const html = `
    <div class="receive-view" id="returnReceiveView">
   
      <div class="action-bar">
        <button class="confirm-btn" @click="confirmUsage">确认归还</button>
       <div>
         <div class="scan-input" style="display:inline-block; margin-right:10px;">
          <input readonly id="returnscanInput" v-model="scanInput" @keyup.enter="handleScan" placeholder="扫描标签">
          <!-- 主要用于测试避免激活软件盘 -->
          <button @click="clearScan">清空</button>
        </div>
       
       </div>
      </div>
      <label v-if="notStock.length>0">下述标签无法归还，因为该标签已存在系统中！</label>
      <div class="not-stock-list"  v-if="notStock.length>0">
       
        <label class="not-stock-label" v-for="item in notStock" :key="item">{{item.rfid}}</label>
      </div>
         <!-- 添加加载对话框 -->
        <div v-if="isLoadingDialogVisible" class="loading-dialog">
          <div class="loading-content">
            <div class="spinner"></div>
            <p class="loading-text">正在加载...</p>
          </div>
        </div>


      <div>
        <button v-if="invalidTags.length > 0" @click="openDialog" style="font-size: 16px;padding: 10px 15px;background-color: #1890ff;color: #fff;border: none;border-radius: 4px;cursor: pointer;margin-bottom: 10px;margin-right: 10px;">盘点耗材信息详情</button>
         <button v-if="invalidTags.length > 0" class="clear-list-btn" @click="clearList"  style="margin-right:10px;">清空列表</button>
        <label class="item-count" style="font-size: 16px;">一共有 <span style="color: #1890ff;font-size: 20px;margin:0px 5px;">{{ invalidTags.length }}</span> 个耗材</label>
      </div>

      <div v-if="showDialog" class="dialog-overlay">
        <div class="dialog">
          <h3>盘点耗材信息详情</h3>
          <table class="dialog-table inventory-table" >
            <thead class="dialog-table-header">
              <tr>
                <th>院内码</th>
                <th>商品名称</th>
                <th>耗材子码</th>
                <th>规格型号</th>
                <th>品牌</th>
                <th>生产厂家</th>
                <th>生产日期</th>
                <th>截止日期</th>
                <th>批号</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in invalidTags" :key="item.id">
                <td>{{ item.rfid }}</td>
                <td>{{ item.name }}</td>
                <td>{{ item.code }}</td>
                <td>{{ item.spec }}</td>
                <td>{{ item.brand }}</td>
                <td>{{item.manufacturer}}</td>
                <td>{{item.productionDate}}</td>
                <td>{{item.expiryDate}}</td>
                <td>{{item.batch}}</td>
              </tr>
            </tbody>
          </table>
          <button @click="closeDialog" class="close-btn">返回</button>
        </div>
      </div>

      <div class="inventory-table-container">
        <table class="inventory-table">
          <thead class="inventory-table-header">
            <tr>
              <th>院内码</th>
              <th>商品名称</th>
              <th>耗材子码</th>
              <th>规格型号</th>
              <th>品牌</th>
              <th>操作</th>
              <th>标记</th>
            </tr>
          </thead>
          <tbody class="inventory-table-body">
            <tr v-if="invalidTags.length === 0">
              <td colspan="7" class="no-data">暂无数据</td>
            </tr>
            <tr v-for="item in invalidTags" :key="item.id">
              <td>{{ item.rfid }}</td>
              <td>{{ item.name }}</td>
              <td>{{ item.code }}</td>
              <td>{{ item.spec }}</td>
              <td>{{ item.brand }}</td>
              <td>
                <button class="remove-btn" style="font-size: 16px;" @click="removeItem(item.id,item.rfid)">移除</button>
              </td>
              <td><button class="mark-btn" style="font-size: 16px;" @click="missingReading(item.id)">漏读</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    `;
    dom.current.innerHTML = html;

    const { createApp, ref, onMounted, onBeforeUnmount, watch } = Vue;

    // 如果已经存在应用实例，先卸载它
    if (app.current) {
      app.current.unmount();
    }

    app.current = createApp({
      setup() {
        const scanInput = ref('');
        const invalidTags = ref([]);
        const inventoryItems = ref([]);
        const notStock = ref([]);
        const showDialog = ref(false); // 控制对话框显示

        const isLoadingDialogVisible = ref(false);

        let client;

        // 监听退库页面的输入事件，当监听到扫码枪的输入事件时，阻止软件盘的激活，并将扫码枪中扫描到的内容传给输入框


        function connectMqtt() {
          client = mqtt.connect('ws://localhost:1882/mqtt');

          client.on('connect', () => {
            client.subscribe('table/#', (err) => {
              if (!err) {
                console.log('订阅成功');
              }
            });
          });

          client.on('message', async (topic, message) => {

            const data = JSON.parse(message.toString());
            if (data.event === 'GpiStart' && data.GpiPort === 1 && data.Level === "high") {
              // 红外激活盘点
              if (!yao_amis.getToken()) {
                // 判断是否使用红外激活盘点
                if (systemSettings.isOpenInfraredNFC) {
                  // 使用 
                  startNFCLoginTimer()
                }

              }

              if (yao_amis.getToken() && systemSettings.isOpenInfrared && !isChecking) {
                startChecking();
                stopCheckingTimer();
              }

            }

            else if (data.event === 'GpiOver' && data.GpiPort === 1 && data.Level === "low") {
              console.log('红外感应到人离开！');
              // 当用户未登录时，离开即停止，登录时，则账号退登才停止
              if (!yao_amis.getToken()) {
                closeNFCLoginTimer();
              }

              if ('speechSynthesis' in window) {
                speechSynthesis.cancel(); // 取消当前的语音播报
              }

            }

            else if (data.status === 200 && data.user) {
              invalidTags.value = [];
              inventoryItems.value = [];
              notStock.value = []
            }


            if (data.EPC) {
              data.EPC = data.EPC.substring(0, 18);
              const existingItem = inventoryItems.value.find(item => item.consumableCode === data.EPC);
              if (!existingItem) {
                inventoryItems.value.unshift({ consumableCode: data.EPC })
                try {
                  const response = await axios.post("/api/room/table/rfid/infrared_inventory", {
                    rfidTags: [{ EPC: data.EPC }],
                    scanList: [],
                    operator_name: "",
                    operator_id: 0
                  }, {

                    headers: { 'Content-Type': 'application/json' }
                  });

                  if (response.status !== 200) {
                    return;
                  }
                  if (response.data.status === 0 && response.data.data) {
                    if (response.data.data.notInStock.length > 0) {
                      playAudio();
                      invalidTags.value.unshift(...response.data.data.notInStock);
                    }
                    for (let i = 0; i < response.data.data.inStock.length; i++) {
                      let _rs = notStock.value.find(item => item.rfid === response.data.data.inStock[i].rfid)

                      if (!_rs) {
                        playAudio("已归还，请上架");
                        props.env.notify('info', data.EPC + '已归还，请上架');
                        notStock.value.push(response.data.data.inStock[i]);
                      }
                    }
                    // notStock.value.push(...response.data.data.inStock)

                    // inventoryItems.value.unshift({ consumableCode: data.EPC })
                    return;
                  } else if (!response.data.data) {
                    let _rs = notStock.value.find(item => item.rfid === data.EPC)
                    if (!_rs) {
                      playAudio("获取耗材信息失败");
                      notStock.value.push({ rfid: data.EPC });
                    }
                  }
                } catch (error) {
                  console.error('获取耗材信息失败:', error);
                  playAudio('获取耗材信息失败,因为' + error)
                  props.env.notify('error', '无法从 SPD 获取到的耗材信息')
                }
              }
            }
          });
        }

        // 在 setup 函数中添加这个 ref
        const isLoading = ref(false);


        async function handleScan() {
          if (scanInput.value.trim()) {
            isLoadingDialogVisible.value = true; // 显示加载对话框

            try {
              const response = await axios.post("/api/room/table/rfid/infrared_inventory", {
                rfidTags: [{ EPC: scanInput.value.trim() }],
                operator_name: "",
                operator_id: 0,
                Type: '扫码'
              }, {
                headers: {
                  'Content-Type': 'application/json',
                  "Sec-Fetch-Mode": "cors"
                }
              });

              // 处理响应...
              if (response.data.status !== 0) {
                notStock.value.push(scanInput.value);
              } else if (response.data.status === 0 && response.data.data) {
                let isExist = invalidTags.value.find(item => item.rfid === response.data.data.rfid)
                if (!isExist) {
                  invalidTags.value.unshift(...response.data.data.notInStock);
                  inventoryItems.value.unshift({ consumableCode: scanInput.value });
                }
                let _rs = notStock.value.find(item => item.rfid === response.data.data.inStock[0].rfid)
                if (!_rs) {
                  notStock.value.push(...response.data.data.inStock);
                }

              } else if (response.data.code === 500) {
                // notStock.value.push({ rfid: scanInput.value });

                let isExist = notStock.value.find(item => item.rfid === scanInput.value)
                if (!isExist) {
                  notStock.value.push({ rfid: scanInput.value });
                  inventoryItems.value.unshift({ consumableCode: scanInput.value });
                }

                props.env.notify('error', '无法从 SPD 获取对应耗材信息');
                playAudio('无法从 SPD 获取对应耗材信息');

              } else if (!response.data.data) {
                let isExist = notStock.value.find(item => item.rfid === scanInput.value)
                playAudio('获取耗材信息失败');
                if (!isExist) {
                  notStock.value.push({ rfid: scanInput.value });
                }
                // notStock.value.push(scanInput.value);
              }

            } catch (error) {
              console.error('扫描处理失败:', error);
              props.env.notify('error', '扫描失败');
              playAudio('扫描失败');
            } finally {
              isLoadingDialogVisible.value = false; // 隐藏加载对话框
              scanInput.value = ''; // 清空输入
            }
          }
        }

        function clearScan() {
          scanInput.value = '';
        }
        // 确认退回
        function confirmUsage() {
          let token = yao_amis.getToken();
          if (token) {
            let user = JSON.parse(sessionStorage.getItem('xgen:user')).value;

            fetch('/api/room/table/rfid/infrared_return_to_warehourse', {
              method: 'post',
              headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Mode': 'cors', 'Authorization': 'Bearer ' + token, 'Cookie': token },
              body: JSON.stringify({
                'list': invalidTags.value,
                'operator_id': user.id,
                'operator_name': user.name,
              })
            }).then(response => {

              return response.json();
            }).then(data => {
              if (data.status !== 0) {
                playAudio('归还失败')
                props.env.notify('error', data.msg);
                return;
              }
              playAudio('归还成功')
              props.env.notify('success', '执行成功');
              inventoryItems.value = [];
              invalidTags.value = [];
            })

          } else {
            // console.log("token is null");
            // alert("请先登录!");
            const dialog_login = loginDialog();

            props.onAction(
              event,
              {
                type: 'action',
                label: '弹个框',
                ...dialog_login
              },
              {} // 这是 data
            );
          }
        }

        function removeItem(id, rfid) {
          inventoryItems.value = inventoryItems.value.filter(item => item.consumableCode
            !== rfid);
          invalidTags.value = invalidTags.value.filter(item => item.id !== id)
        }

        function missingReading(id) {
          invalidTags.value.forEach((item, index) => {

            if (item.id === id) {
              invalidTags.value[index]['exception'] = '漏读'
            }

          });

        }

        function clearList() {
          notStock.value = []
          inventoryItems.value = [];
          invalidTags.value = []
        }

        function openDialog() {
          showDialog.value = true;
        }

        function closeDialog() {
          showDialog.value = false;
        }

        const componentRoot = ref(null);

        // 扫码枪禁止激活软件盘
        function handleBarcodeInput(event) {
          if (!yao_amis.getToken()) {
            console.log("请先登录");
            window.playAudio("请先登录");
            return;
          }

          const activeElement = document.activeElement;

          // 如果当前焦点在输入框上且是用户手动点击的，则不处理,让用户正常输入，激活软键盘

          if (activeElement.tagName === 'INPUT' && activeElement.id === 'returnscanInput' && event.isTrusted) {

            return;
          }
          // 防止其他情况下的软键盘弹出
          event.preventDefault();
          // 如果是回车键，表示扫码结束
          if (event.key === 'Enter') {
            handleScan();
            return;
          }

          // 累积扫码内容
          scanInput.value += event.key;


        }




        onMounted(async () => {

          inventoryItems.value = []
          invalidTags.value = []
          notStock.value = []
          connectMqtt();

          // 添加键盘事件监听器
          document.addEventListener('keydown', handleBarcodeInput);

          // 为输入框添加点击事件，允许手动输入
          const inputElement = document.getElementById('returnscanInput');
          if (inputElement) {
            inputElement.addEventListener('click', (e) => {
              e.target.readOnly = false;
            });
            // 默认设置为只读，防止软键盘弹出
            inputElement.readOnly = true;
          }

        });

        onBeforeUnmount(() => {
          if (client) {
            client.end();
          }
          // 移除键盘事件监听器
          document.removeEventListener('keydown', handleBarcodeInput);
        });

        return {
          scanInput,
          invalidTags,
          inventoryItems,
          notStock,
          showDialog,
          handleScan,
          clearScan,
          confirmUsage,
          removeItem,
          clearList,
          openDialog,
          closeDialog,
          missingReading,
          isLoadingDialogVisible,
          componentRoot,
        };
      }
    });
    // 添加样式
    const style = document.createElement('style');
    style.textContent = `
      .receive-view {
        padding: 20px;
      }
      .action-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 20px;
      }
      .confirm-btn {
        padding: 15px 25px;
        background-color: #1890ff;
        color: white;
        border: none;
        border-radius: 8px!important;
        cursor: pointer;
        font-size: 1.8rem!important;
      }
      .scan-input {
        display: flex;
        align-items: center;
      }
      .scan-input input {
        margin-right: 10px;
        padding: 8px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
      }
      .scan-input button {
        padding: 8px 15px;
        background-color: #f0f0f0;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        cursor: pointer;
      }
      .item-count {
        margin-bottom: 10px;
      }
      .inventory-table-container {
        width: 100%;
        overflow-x: auto;
      }
      .inventory-table {
        width: 100%;
        border-collapse: collapse;
        border-radius: 5px;
      }
      .inventory-table th, .inventory-table td {
        border: 1px solid #d9d9d966;
        padding: 12px;
        text-align: left;
        border-radius: 5px;
        font-size: 20px;
      }
      .inventory-table th {
        font-weight: 500;
        font-size: 20px;
        background-color: #f7f8fa;
        color: #151b26;
        border: 0px;
        border-radius: 5px;
      }
      .no-data {
        text-align: center;
        color: #999;
      }
      .clear-list-btn {
        padding: 10px 20px;
        background-color: #ff4d4f;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        margin-left: 10px;
      }
      .remove-btn {
        padding: 7px 15px;
        border-radius: 5px;
        background-color: #f23d3d;
        color: #fff;
        border: 0px;
      }
      .mark-btn {
        padding: 7px 15px;
        border-radius: 5px;
        background-color: #2468f2;
        color: #fff;
        border: 0px;
      }
      .not-stock-list {
        display: flex;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .not-stock-label {
       font-size: 18px;
       background-color: #f9fafb;
       color: #f38826;
       margin: 4px 10px;
       padding: 4px 5px;
       border-radius: 5px;
      }
      .dialog-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        display: flex;
        justify-content: center;
        align-items: center;
      }
      .dialog {
        position: relative; /* 使子元素可以绝对定位 */
        background-color: white;
        padding: 20px;
        border-radius: 8px;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
        width: 80%;
        height: 80%;
        overflow-y: auto; /* 允许内容滚动 */
      }
      .dialog-table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 20px;
      }
      .dialog-table th, .dialog-table td {
        font-weight: 400;
        color: #374151;
        border: 0px;
        text-align: center;
      }
      .dialog-table th {
        background-color: #f7f8fa;
        // font-weight: bold;
      }
        .close-btn {
        position: absolute;
        top: 10px;
        right: 10px;
        padding: 10px 18px;
        background-color: #1890ff;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        font-size:18px !important;
      }

       .loading-dialog {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      display: flex;
      justify-content: center;
      align-items: center;
      background-color: rgba(0, 0, 0, 0.5);
      z-index: 9999;
    }

    .loading-content {
      background-color: white;
      padding: 30px;
      border-radius: 10px;
      text-align: center;
      box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
    }

    .spinner {
      border: 4px solid #f3f3f3;
      border-top: 4px solid #1890ff;
      border-radius: 50%;
      width: 50px;
      height: 50px;
      animation: spin 1s linear infinite;
      margin: 0 auto 20px;
    }

    .loading-text {
      font-size: 20px;
      color: #1890ff;
      margin: 0;
    }

    @keyframes spin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
    `;
    document.head.appendChild(style);

    app.current.mount(dom.current);

    // 清理函数
    return () => {
      if (app.current) {
        app.current.unmount();
      }
      if (style.parentNode) {
        style.parentNode.removeChild(style);
      }
    };
  }, []); // 空数组作为依赖，确保效果只运行一次

  return React.createElement("div", {
    ref: dom,
  });
}


// 头部时间
function CustomVueHeaderComponent(props) {
  let dom = React.useRef(null);
  let app = React.useRef(null);

  React.useEffect(function () {

    const html = `
    <div class="container">
        <!--时间-->
      <div class="time_view">
        <label class="date">
          {{dateStr}}
        </label>
        <label class="time">
          {{timeStr}}
        </label>
      </div>
      <!--登录-->
      <div class="login_view">
        <div class="user_view" v-if="isLogined">{{loginUser.type}} : {{loginUser.name}}  |</div>
        <button class="login_in" v-if="!isLogined" @click="login_in">登录</button>
        <button class="login_out" v-if="isLogined" @click="login_out">登出</button>
      </div>
    </div>
    `;
    dom.current.innerHTML = html;
    dom.current.style.width = '100%'
    dom.current.style.height = '100%'



    const { createApp, ref, onMounted, onBeforeUnmount, watch } = Vue;

    // 如果已经存在应用实例，先卸载它
    if (app.current) {
      app.current.unmount();
    }

    app.current = createApp({
      setup() {

        const timeStr = ref(null);
        const dateStr = ref(null);
        const isLogined = ref(false);
        let timer = null;
        const loginUser = ref({})
        let dialog_login = loginDialog();


        let inactivityTime = 0;
        let timeToInactive = 1000 * 60 * 2; // 2分钟

        // 在用户进行操作时重置定时器
        document.addEventListener('mousemove', resetTimer);
        document.addEventListener('keypress', resetTimer);
        document.addEventListener('touchstart', resetTimer);



        function mqttClient() {
          const client = mqtt.connect('ws://localhost:1882/mqtt');

          client.on('connect', function () {
            // 订阅主题
            client.subscribe('table/logined', function (err) {
              if (!err) {
                console.log('Subscribed to table/logined topic2');
              }
            });
          });

          // 监听消息
          client.on('message', function (topic, message) {
            // 处理收到的消息
            const data = JSON.parse(message.toString());

            if (data.status === 200 && yao_amis.getToken()) {
              isLogined.value = true;
              loginUser.value = data.user;
              let overTimeConsumptionNumber = data.overTimeConsumptionNumber
              if ('speechSynthesis' in window) {
                speechSynthesis.cancel(); // 取消当前的语音播报
              }

              window.playAudio(loginUser.value.name + "登录成功");
              if (overTimeConsumptionNumber > 0) {
                window.playAudio(`您有${overTimeConsumptionNumber}个超时未归还耗材，请尽快归还`);
                //  弹窗提示
                props.env.notify('warning', `<span style="color:red;font-size: 18px;">您有 ${overTimeConsumptionNumber} 个超时未归还耗材，请尽快归还</span>`);
             
              }
              // 盘点
              startChecking();
              stopCheckingTimer();

            }
          });
        }

        // 获取时间
        async function getTime() {
          let _rs = await axios.get('/api/room/time/getTime');
          if (_rs.status !== 200) {
            console.log("获取时间失败");
            return
          }
          let timestamp = _rs.data

          let _date = new Date(timestamp);

          // 转换为指定格式的日期
          const year = _date.getFullYear();
          const month = (_date.getMonth() + 1).toString().padStart(2, '0'); // 月份从0开始，需要加1
          const day = _date.getDate().toString().padStart(2, '0');
          const formattedDate = `${year}年${month}月${day}日`;

          // 转换为指定格式的时间
          const hours = _date.getHours().toString().padStart(2, '0');
          const minutes = _date.getMinutes().toString().padStart(2, '0');
          const formattedTime = `${hours}:${minutes}`;

          dateStr.value = formattedDate;
          timeStr.value = formattedTime

        }

        // 判断 token 是否过期
        function istokenValid() {

          if (!yao_amis.getToken()) {
            isLogined.value = false;
            loginUser.value = ""
          } else {
            isLogined.value = true;
            loginUser.value = JSON.parse(sessionStorage.getItem("loginUserInfo")).value
          }
        }

        function login_in() {
          // 登录成功后； islogined= true

          props.onAction(
            event,
            {
              type: 'action',
              label: '弹个框',
              ...dialog_login
            },
            {} // 这是 data
          );
          return;
        }

        function login_out() {
          window.yao_amis.logout(false);
          isLogined.value = false;
          // sessionStorage.setItem()
          console.log('用户长时间未操作，执行登出逻辑');
          // 登出后,关闭nfc定时器
          closeNFCLoginTimer();
          if (systemSettings.duration === 0 && !yao_amis.getToken() && isChecking) {

            stopChecking();
          }
        }

        // 页面是否长时间未操作


        function resetTimer() {
          clearTimeout(inactivityTime);
          inactivityTime = setTimeout(login_out, timeToInactive);
        }


        function CustomVueIsLongWait() {
          // 在页面加载时设置定时器
          window.onload = function () {
            resetTimer();
          };
        }


        getTime();
        istokenValid();
        CustomVueIsLongWait();
        mqttClient();

        onMounted(() => {
          setTimeout(() => {
            timeToInactive = systemSettings ? systemSettings.TokenValidityPeriod
              * 1000 * 60 : 1000 * 60 * 2;

          }, 500);

          timer = setInterval(() => {
            getTime();
            istokenValid();
          }, 1000 * 30);

          // 判断当前是否处于登录状态，如果处于登录状态开启nfc,并将开启盘点还是将盘点状态改为true
          if (yao_amis.getToken()) {
            startNFCLoginTimer();
            if (systemSettings && systemSettings.duration === 0) {
              startChecking();
              stopCheckingTimer();
            }

          }

        });

        onBeforeUnmount(() => {
          clearInterval(timer)
        });

        return {
          timeStr,
          dateStr,
          isLogined,
          loginUser,
          login_in,
          login_out,
        };
      }
    });

    // 添加样式
    const style = document.createElement('style');
    style.textContent = `
 
    .container{
      display: flex;
      width: 100%;
      height: 100%;
      justify-content: space-around;
    }

    .date,.time{
    padding-left: 50px;
    font-size: 28px;
    color: #007bff;
    font-weight: bold !important;
    }

    .login_view{
      font-size: 22px;
      display: flex;
      flex-direction: row;
      align-items: center;
      justify-content: center;
      margin-left: auto;
    }

  .login_in,.login_out{
    border-radius:9px;
    padding:8px 18px;
    margin: 5px 0px!important;
    background-color: #1890ff;
    border: 0px;
    color: white;
    
  }

  .user_view{
     color: #007bff;
     font-size:28px !important;
     margin-right: 10px;

  }

  .time_view{
    // display: flex;
    // align-items: center;
    // justify-content: center;
    margin-left: 30%;
  }
     
    `;
    document.head.appendChild(style);

    app.current.mount(dom.current);

    return () => {
      if (app.current) {
        app.current.unmount();
      }
      if (style.parentNode) {
        style.parentNode.removeChild(style);
      }
    };
  }, []);

  return React.createElement("div", {
    ref: dom
  })
}



function CustomVueFaceLoginComponent(props) {
  let dom = React.useRef(null);
  let app = React.useRef(null);

  React.useEffect(function () {
    // 从这里开始写自定义代码，dom.current 就是新创建的 dom 节点
    // 可以基于这个 dom 节点对接任意 JavaScript 框架，比如 jQuery/Vue 等

    const html = `
    <div>
    </div>
    `;
    dom.current.innerHTML = html;

    const { createApp, ref } = Vue;

    const app = createApp({
      setup() {

        const loginUser = ref({ user: "", faceID: "" })
        const LoginFaceID = ref("")

        function mqttClient() {

          const client = mqtt.connect('ws://localhost:1882/mqtt');
          client.on('connect', function () {
            // 订阅主题
            client.subscribe('hv/topic/#', function (err) {
              if (!err) {
                console.log('Subscribed to hv/topic topic');
              }
            });
          });

          // 监听消息 //   // 监听消息
          client.on('message', function (topic, message) {
            // 处理收到的消息
            console.log("data", message.toString());
            const data = message.toString();



            let keyValuePairs = data.split(',').map(pair => pair.split('='));
            let obj = {};

            keyValuePairs.forEach(pair => {
              obj[pair[0]] = isNaN(pair[1]) ? pair[1] : parseInt(pair[1]);
            });


            if (yao_amis.getToken() && obj.FID === LoginFaceID.value) {
              return;
            }


            fetch("/api/face-detection/face-recognition", {
              method: "POST",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                "faceID": obj.FID
              })
            }).then(res => {

              if (!res.ok) {
                console.log("人脸识别失败");
                return;
              }
              return res.json();
            }).then(response => {

              if (response.status === 0) {
                LoginFaceID.value = obj.FID
                yao_amis.login(response.data, response)

              } else {

                console.log("人脸识别失败");
              }
            })


          });

        }

        // 登录成功后
        function LoginAfter() {
          client.on('connect', function () {
            // 订阅主题
            client.subscribe('table/logined', function (err) {
              if (!err) {
                console.log('Subscribed to table/logined topic');
              }
            });
          });

          client.on('message', function (topic, message) {
            // 处理收到的消息
            const data = JSON.parse(message.toString());
            if (data.status === 200) {
              loginUser.value.user = data.user.id

            }
          });
        }

        mqttClient();

        return {

        };
      }
    });

    app.mount(dom.current);
  }, []);
  return React.createElement("div", {
    ref: dom,
  });
}

