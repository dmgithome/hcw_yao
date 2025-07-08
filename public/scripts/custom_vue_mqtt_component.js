// mqtt连接
console.log('mqtt连接');

if (window.setupMQTTClient) {
    const topic = 'table/logined';
    const client = window.setupMQTTClient(handleMqttMessage);
    client.subscribe(topic);
    dom.mqttClient = client;
}

function handleMqttMessage(topic, message) {
    console.log('topic received:', topic);
    console.log('Message received:', message);
    onChange(message.toString(), 'mqtt_message');
    var jsObjMqtt = JSON.parse(message.toString());

    if (jsObjMqtt.status === 200) {
        console.log('登录');
        clearInterval(this.faceLoginTime);
        props.onAction(event, {
            type: "action",
            actionType: "close"
        });
    }
}

async function processGpioMessage(topic, message) {
    try {
        const jsObjMqtt = JSON.parse(message.toString());
        const count = jsObjMqtt.inCount || jsObjMqtt.outCount;
        const date = jsObjMqtt.time;
        const actionType = topic.includes('/in') ? '进门' : '出门';

        console.log(`${actionType}次数: ${count} ${actionType}时间: ${date}`);
        onChange(`${actionType}时间:`, 'inOrOut');
        onChange(date, 'inDoorTime');
        console.log('事件类型', actionType);
        
        if (actionType === '进门') {
            // await sendInventoryRequest(actionType);
            await sendGetLogin();
        } else if (actionType === '出门') {
            // 监听到出门事件，退登
            // window.yao_amis.logout(false);
            // doAction({
            //     actionType: 'hidden',
            //     componentId: 'logoutPanel'
            // });
            // doAction({
            //     actionType: 'show',
            //     componentId: 'loginPanel'
            // });
            // doAction({
            //     actionType: 'changeActiveKey',
            //     componentId: 'tabs-main',
            //     args: {
            //         activeKey: "first-tab"
            //     }
            // });
            // window.location.href = '/room';
        }
    } catch (error) {
        console.error('Error parsing MQTT message:', error);
    }
}

// 获取门禁开门事件
async function sendGetLogin() {
    try {
        const response = await fetch('/api/room/user/automatic_login', {
            method: 'get',
            headers: {
                'Content-Type': 'application/json',
                "Sec-Fetch-Mode": "cors"
            }
        });

        if (!response.ok) {
            console.log("自动登录错误");
            return;
        }

        const loginData = await response.json();

        yao_amis.login(loginData.data, loginData);
        console.log('login初始化完毕，开始跳转：', Date());

        // 在登录成功后执行页面跳转
        window.location.href = '/room';
        props.data.isUnderInventory = false;
        onChange(props.data.isUnderInventory, 'isUnderInventory');
        props.data.isShowLoading = false;
        onChange(false, 'isShowLoading');

        props.data.inStock = [];
        props.data.notInStock = [];
        props.data.rfidTags = [];
        onChange(data.inStock, 'inStock');
        onChange(data.notInStock, 'notInStock');
    } catch (error) {
        console.error('自动登录出错:', error);
    }
}