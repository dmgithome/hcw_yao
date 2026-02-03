// Pressure helper: seed no-order inbound data (no SPD dependency)
// Purpose: write path coverage for pressure testing

function nowMs() {
  return Date.now ? Date.now() : new Date().getTime();
}

function formatDate(d) {
  var dt = d instanceof Date ? d : new Date(d);
  var y = dt.getFullYear();
  var m = String(dt.getMonth() + 1).padStart(2, "0");
  var day = String(dt.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

function genRfid(prefix, idx) {
  var rnd = Math.floor(Math.random() * 1000000);
  return String(prefix) + "_" + String(nowMs()) + "_" + String(idx) + "_" + String(rnd);
}

function SeedNoOrderInbound(payload) {
  var count = payload && payload.count ? Number(payload.count) : 20;
  var target = payload && payload.target_location_id ? payload.target_location_id : null;
  var waitMs = payload && payload.waitMs !== undefined ? Number(payload.waitMs) : null;
  if (!target) {
    return Process("scripts.return.Error", null, 400, "target_location_id required");
  }
  if (!count || count <= 0) count = 20;

  var codePrefix = payload && payload.codePrefix ? String(payload.codePrefix) : "PT_PRESSURE";
  var namePrefix = payload && payload.namePrefix ? String(payload.namePrefix) : "pressure_test";
  var cabinetID = payload && payload.cabinetID ? Number(payload.cabinetID) : 0;

  var items = [];
  var prodDate = formatDate(new Date());
  var expDate = formatDate(new Date(nowMs() + 365 * 24 * 60 * 60 * 1000));
  for (var i = 0; i < count; i++) {
    items.push({
      rfid: genRfid(codePrefix, i),
      name: namePrefix,
      code: codePrefix,
      unit: "EA",
      num: 1,
      price: 0,
      spec: "",
      brand: "",
      manufacturer: "",
      cabinetID: cabinetID,
      batch: "",
      expiryDate: expDate,
      productionDate: prodDate,
      dictionaryID: 0
    });
  }

  Process("scripts.hv3.stock.inbound.TxNoOrderInbound", {
    itemsToInsert: items,
    target_location_id: Number(target)
  });

  return Process(
    "scripts.return.Success",
    { inserted: items.length, rfids: items.map(function (x) { return x.rfid; }), codePrefix: codePrefix },
    "seed ok"
  );
}
