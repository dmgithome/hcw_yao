"""使用临时 SQLite 数据库验证真实 Yao 库存接口，需要已构建的项目 Docker 镜像。"""
import argparse
import json
import shutil
import sqlite3
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODELS = (
    "stock/pda_operation", "stock/pda_checkout_receipt", "stock/inventory", "stock/locations",
    "stock/transfer_order", "stock/transfer_order_item", "stock/stock_movement",
    "stock/pending_inbound_order", "log/take_and_return", "log/take_and_return_detail",
    "log/inbound_and_return_order", "log/inbound_and_return_detail", "warning/overtake",
    "dictionary/all", "setting/business", "cabinet/cabinet",
)
SCRIPTS = ("stock/pda_operation.js", "stock/transfer.ts", "stock/inbound.js", "stock/stock.js",
           "dictionary/all.js", "utils/time.js", "utils/sqlite.js")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def copy(app, path):
    target = app / path
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / path, target)


def prepare(app):
    for name in MODELS:
        copy(app, f"models/hv3/{name}.mod.yao")
    for name in SCRIPTS:
        copy(app, f"scripts/hv3/{name}")
    copy(app, "scripts/return.ts")
    write_json(app / "app.yao", {"name": "库存回归测试", "short": "PT", "description": "库存回归测试",
                                 "version": "1.0.0", "xgen": "1.0"})
    for model in ("user", "dept"):
        columns = [{"name": "id", "type": "id"}, {"name": "name", "type": "string"}]
        spec = {"name": model, "table": {"name": "test_" + model}, "columns": columns}
        if model == "user":
            columns.extend([{"name": "dept_id", "type": "integer", "nullable": True},
                            {"name": "dictionaryManagementPermission", "type": "string", "nullable": True}])
            spec["relations"] = {"dept": {"type": "hasOne", "model": "admin.dept",
                                          "key": "id", "foreign": "dept_id"}}
        write_json(app / f"models/admin/{model}.mod.yao", spec)
    (app / ".env").write_text("YAO_ENV=development\nYAO_DB_DRIVER=sqlite3\n"
                              "YAO_DB_PRIMARY=/data/app/test.sqlite\n", encoding="utf-8")


def seed(db, table, **fields):
    for _, col, sql_type, required, default, pk in db.execute(f'PRAGMA table_info("{table}")'):
        if col not in fields and not pk and required and default is None:
            fields[col] = 0 if "INT" in sql_type or "DOUBLE" in sql_type else ""
    columns = ", ".join(f'"{key}"' for key in fields)
    marks = ", ".join("?" for _ in fields)
    db.execute(f'INSERT INTO "{table}" ({columns}) VALUES ({marks})', list(fields.values()))


def exercise(app, image):
    prepare(app)
    command = ["docker", "run", "--rm", "--network", "none", "--platform", "linux/amd64",
               "-v", f"{app}:/data/app", "-w", "/data/app", "--env-file", str(app / ".env"),
               "--entrypoint", "/usr/local/bin/yao", image]

    def yao(*args):
        run = subprocess.run([*command, *args], capture_output=True, text=True)
        if run.returncode:
            raise RuntimeError(run.stdout + run.stderr)
        return run.stdout

    yao("migrate", "--force")
    db = sqlite3.connect(app / "test.sqlite")
    try:
        for i in (1, 2):
            seed(db, "locations", id=i, name=f"中心库{i}", type="center", is_active=True)
        labels = [f"label-{i}" for i in range(201)]
        for i, label in enumerate(labels):
            seed(db, "inventory", rfid=label, current_location_id=1, cabinetID=1,
                 status="taken" if i == 200 else "inStock", expiryStatus="normal")
        dictionary = json.loads((app / "models/hv3/dictionary/all.mod.yao").read_text())
        seed(db, dictionary["table"]["name"], subCode="S", name="测试耗材",
             manufacturer="测试", unit="件", brand="T", dictionaryStatus="enable")
        seed(db, "test_user", id=1, name="测试人员")
        config = json.loads((app / "models/hv3/setting/business.mod.yao").read_text())
        if not db.execute(f'SELECT 1 FROM "{config["table"]["name"]}"').fetchone():
            seed(db, config["table"]["name"], **config["values"][0])
        db.commit()

        def configure(method, body):
            source = f'function run() {{return Process("scripts.hv3.stock.{method}",{json.dumps(body)});}}'
            (app / "scripts/check.js").write_text(source, encoding="utf-8")

        def result():
            output = yao("run", "scripts.check.run").rsplit("Response", 1)[-1]
            return json.JSONDecoder().raw_decode(output[output.index("{"):])[0]

        def send(method, body, status):
            configure(method, body)
            receipt = result()
            assert receipt["status"] == status, receipt
            assert receipt["request_id"] == body["request_id"], receipt
            return receipt

        def count(sql, params=()):
            return db.execute(sql, params).fetchone()[0]

        db.execute("CREATE TRIGGER pda_apply_operation_v1 AFTER INSERT ON pda_operation "
                   "BEGIN SELECT RAISE(ABORT,'legacy trigger still active'); END")
        db.commit()
        transfer = "transfer.submitFromPda"
        move = dict(request_id="invalid", operator_id=1, to_location_id=2, rfid_list=labels)
        send(transfer, move, 400)
        assert count("SELECT count(*) FROM inventory WHERE current_location_id=2") == 0
        db.execute("UPDATE inventory SET status='inStock' WHERE rfid=?", (labels[-1],))
        db.commit()
        move["request_id"] = "all-201"
        first = send(transfer, move, 200)
        assert first["data"]["success_count"] == 201 and send(transfer, move, 200) == first
        assert count("SELECT count(*) FROM transfer_order_items") == 201
        assert count("SELECT count(*) FROM stock_movement") == 201
        send(transfer, dict(move, to_location_id=1), 409)

        inbound = dict(request_id="mixed", userID=1, type="hasOrder", target_location_id=1,
                       bindingId=1, items=[dict(rfid=r, code="S") for r in ("fresh", labels[0])])
        first = send("inbound.hasOrderAddStock", inbound, 207)
        assert first["data"]["accepted"] == ["fresh"]
        assert [r["rfid"] for r in first["data"]["rejected"]] == labels[:1]
        assert send("inbound.hasOrderAddStock", inbound, 207) == first
        assert count("SELECT count(*) FROM inboundAndReturnDetail") == 1

        assert count("SELECT COUNT(*) FROM inboundAndReturnOrder o JOIN inboundAndReturnDetail d "
                     "ON d.inboundOutboundOrderID=o.id WHERE o.time=d.created_at AND o.time=o.created_at") == 1
        checkout = "stock.createTakeAndReturnLog"
        take = dict(request_id="take", userID=1, cabinetID=1, openDoorTime="2026-01-01 08:00:00",
                    closeDoorTime="2026-01-01 08:01:00", from_location_id=2, to_location_id=1,
                    takeList=[{"rfid": labels[0], "code": "S"}], returnList=[])
        first = send(checkout, take, 200)
        assert first["data"]["detailIdsByRfid"][labels[0]] > 0
        assert send(checkout, take, 200) == first
        assert count("SELECT COUNT(*) FROM TakeAndReturnLog h JOIN TakeAndReturnLogDetail d "
                     "ON d.operationRecordId=h.id JOIN stock_movement m ON m.rfid=d.rfid "
                     "WHERE m.operation_type='Take' AND h.created_at=d.created_at AND h.created_at=m.created_at") == 1
        ret = dict(take, request_id="return", from_location_id=1, takeList=[],
                   returnList=[{"rfid": labels[0], "expected_current_location_id": 1}])
        returned = send(checkout, ret, 200)
        assert count("SELECT current_location_id FROM inventory WHERE rfid=?", (labels[0],)) == 2
        db.execute("UPDATE test_user SET dictionaryManagementPermission='byOutboundOrder' WHERE id=1")
        for tag, allowed in zip(labels[4:7], ([1], [2], [])):
            seed(db, "pendingInboundOrder", rfid=tag, orderNo="permission",
                 consumePermission=json.dumps(allowed), type="pending")
        db.commit()
        restricted = dict(take, request_id="permission", takeList=[{"rfid": t} for t in labels[4:7]])
        send(checkout, restricted, 200)
        assert db.execute("SELECT rfid FROM overtakeWarning").fetchall() == [(labels[5],)]
        record = returned["data"]["recordId"]
        db.execute("DELETE FROM TakeAndReturnLogDetail WHERE operationRecordId=?", (record,))
        db.execute("DELETE FROM TakeAndReturnLog WHERE id=?", (record,))
        db.commit()
        assert send(checkout, ret, 200) == returned

        # 在最后写流水时制造错误，之前的库存更新和单据也必须全部回滚。
        retry = dict(move, request_id="fault", to_location_id=1, rfid_list=labels[:2])
        db.execute("CREATE TRIGGER inject_error BEFORE INSERT ON stock_movement "
                   "WHEN NEW.rfid='label-1' BEGIN SELECT RAISE(ABORT,'测试注入'); END")
        db.commit()
        configure(transfer, retry)
        assert result()["status"] == 503
        assert count("SELECT count(*) FROM inventory WHERE current_location_id=1 AND rfid IN (?,?)", labels[:2]) == 0
        assert count("SELECT count(*) FROM pda_operation WHERE request_key='fault'") == 0
        assert count("SELECT count(*) FROM transfer_orders") == 1
        db.execute("DROP TRIGGER inject_error")
        db.commit()
        send(transfer, retry, 200)

        simultaneous = dict(move, request_id="same", to_location_id=1, rfid_list=labels[2:4])
        configure(transfer, simultaneous)
        with ThreadPoolExecutor(3) as pool:
            receipts = [job.result() for job in [pool.submit(result) for _ in range(3)]]
        first = send(transfer, simultaneous, 200)
        assert all(r["status"] == 503 or r == first for r in receipts), receipts
        assert count("SELECT count(*) FROM stock_movement WHERE log_source_id LIKE 'transfer_pda&TRsame-%'") == 2
        assert count("SELECT count(*) FROM transfer_orders") == 3
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", default="hcw_yao-yao-amis-admin-sqlite:latest")
    with tempfile.TemporaryDirectory(prefix="hcw-stock-test-") as folder:
        exercise(Path(folder), parser.parse_args().image)
    print("通过：201 件整单移库、部分入库、分组取用归还、回执重放、归档、回滚和并发提交")
