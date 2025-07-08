// 唯一码追溯
function traceCode(rfid) {
  try {
    console.log("开始追溯: %s", rfid);

    // 获取基础信息
    const _inventoryObj =
      Process("models.hv3.stock.inventory.Get", {
        wheres: [{ column: "rfid", value: rfid }],
        limit: 1,
      })[0] || {};
    const _inboundObj =
      Process("models.hv3.log.inbound_and_return_detail.Get", {
        wheres: [{ column: "rfid", value: rfid }],
        limit: 1,
      })[0] || {};

    const currentStatus = _inventoryObj?.status || "consumed";

    //    let _inbound =Process('models.hv3.log.inbound_and_return_detail.Get', {
    //     wheres: [{ column: "rfid", value: rfid }],
    //     withs: {
    //         inboundOutboundOrder: {
    //             query: {
    //                 select: ["userName", "orderNo", "operationType"]
    //             }
    //         }, cabinet:
    //         {
    //             query: {
    //                 select: ["name"]
    //             }
    //         }
    //     }
    // }).map(item => ({
    //     date: item.created_at,
    //     userName: item.inboundOutboundOrder?.user?.name ||"",
    //     type: item.inboundOutboundOrder?.operationType === 'inbound' ? 'inbound' : 'outbound',
    //     cabinetName: item.cabinet?.name,
    //     orderNo: item.inboundOutboundOrder?.orderNo
    // }))
    //     console.log('_pdRs: %s', _pdRs);

    // 查询所有相关记录
    const records = [
      // 待入库订单（pending_inbound_order）
      ...Process("models.hv3.stock.pending_inbound_order.Get", {
        wheres: [{ column: "rfid", value: rfid }],
        withs: {
          cabinet: {
            query: {
              select: ["name"],
            },
          },
        },
      }).map((item) => ({
        date: item.created_at,
        userName: item.user?.name || "系统",
        type: "pending",
        cabinetName: item.cabinet?.name,
        orderNo: item.orderNo,
      })),

      // 入库/退库明细（inbound_and_return_detail）
      ...Process("models.hv3.log.inbound_and_return_detail.Get", {
        wheres: [{ column: "rfid", value: rfid }],
        withs: {
          inboundOutboundOrder: {
            query: {
              select: ["userName", "orderNo", "operationType"],
            },
          },
          cabinet: {
            query: {
              select: ["name"],
            },
          },
        },
      }).map((item) => ({
        date: item.created_at,
        userName: item.inboundOutboundOrder?.user?.name || "",
        type:
          item.inboundOutboundOrder?.operationType === "inbound"
            ? "inbound"
            : "outbound",
        cabinetName: item.cabinet?.name,
        orderNo: item.inboundOutboundOrder?.orderNo,
      })),

      // 取用/归还明细（take_and_return_detail）
      ...Process("models.hv3.log.take_and_return_detail.Get", {
        select: [
          "id",
          "created_at",
          "type",
          "user_id",
          "rfid",
          "operation_record_id",
          "cabinet_id",
          "name",
          "code",
          "spec",
          "batch",
          "unit",
          "manufacturer",
          "brand",
        ],
        wheres: [{ column: "rfid", value: rfid }],
        withs: {
          operationRecord: {
            query: {
              withs: {
                user: {
                  query: {
                    select: ["name"],
                  },
                },
                cabinet: {
                  query: {
                    select: ["name"],
                  },
                },
              },
            },
          },
        },
      }).map((item) => ({
        date: item.created_at,
        userName: item.user?.name,
        type: item.type,
        cabinetName: item.cabinet?.name,
        orderNo: JSON.stringify(item.operationRecord?.id),
      })),

      // // 消耗记录（消耗）
      // ...Process('models.hv3.consumption.consumption.Get', {
      //     wheres: [{ column: "rfid", value: rfid }]
      // }).map(item => ({
      //     date: item.outboundTime,
      //     userName: item.userName,
      //     type: "outbound",
      //     cabinetName: "",
      //     orderNo: ""
      // }))
    ].sort((a, b) => new Date(b.date) - new Date(a.date));

    console.log("追溯完成1: %s", _inboundObj);
    console.log("追溯完成2: %s", records);

    // Retur
    return Process(
      "scripts.return.Success",
      {
        code: _inboundObj?.code || "",
        name: _inboundObj?.name || "",
        spec: _inboundObj?.spec || "",
        manufacturer: _inboundObj?.manufacturer || "",
        brand: _inboundObj?.brand || "",
        unit: _inboundObj?.unit || "",
        rfid: _inboundObj?.rfid || "",
        batch: _inboundObj?.batch || "",
        type: currentStatus || "consumed",
        items: records.length > 0 ? records : null,
      },
      "追溯查询成功"
    );
  } catch (e) {
    log.Error("追溯失败: %v", e.message);
    console.log("追溯失败: %v", e.message);
    return Process("scripts.return.Error", null, 500, `异常：${e.message}`);
  }
}
