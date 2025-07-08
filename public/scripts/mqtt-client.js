// mqtt-client.js
function setupMQTTClient(onMessageReceived) {
    const client = mqtt.connect('ws://localhost:1882/mqtt');
  
    client.on('connect', () => {
      console.log('MQTT connected');
      //client.subscribe('rfid_door/#');
    });
  
    client.on('message', (topic, message) => {
      //console.log(`Received message: ${message.toString()} on topic: ${topic}`);
    //   amisInstance.updateProps({
    //     data: {
    //       mqttMessage: message.toString()
    //     }
    //   });
      onMessageReceived && onMessageReceived(topic, message.toString());
    });
  
    return client;
  }
  
  window.setupMQTTClient = setupMQTTClient;
  