CREATE TABLE IF NOT EXISTS `gate_unclaimed_record` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `event_id` VARCHAR(64) NOT NULL UNIQUE,
  `device_id` VARCHAR(128) NOT NULL,
  `batch_id` INTEGER NOT NULL,
  `rfid` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255) NOT NULL DEFAULT '',
  `code` VARCHAR(255) NOT NULL DEFAULT '',
  `spec` VARCHAR(255) NOT NULL DEFAULT '',
  `manufacturer` VARCHAR(255) NOT NULL DEFAULT '',
  `unit` VARCHAR(64) NOT NULL DEFAULT '',
  `batch` VARCHAR(255) NOT NULL DEFAULT '',
  `detected_at` VARCHAR(32) NOT NULL,
  `detected_ts` INTEGER NOT NULL,
  `silent_record_only` INTEGER NOT NULL DEFAULT 0,
  `batch_in_stock_count` INTEGER NOT NULL DEFAULT 1,
  `cooldown_suppressed_count` INTEGER NOT NULL DEFAULT 0,
  `detail_json` TEXT NOT NULL DEFAULT '',
  `handling_method` VARCHAR(32) NULL,
  `handler_id` INTEGER NULL,
  `handler_name` VARCHAR(128) NULL,
  `handle_remark` VARCHAR(500) NULL,
  `handled_at` VARCHAR(32) NULL,
  `created_at` VARCHAR(32) NOT NULL
);
CREATE INDEX IF NOT EXISTS `gate_unclaimed_record_rfid_idx` ON `gate_unclaimed_record` (`rfid`);
CREATE INDEX IF NOT EXISTS `gate_unclaimed_record_detected_at_idx` ON `gate_unclaimed_record` (`detected_at`);
CREATE INDEX IF NOT EXISTS `gate_unclaimed_record_device_id_idx` ON `gate_unclaimed_record` (`device_id`);
CREATE INDEX IF NOT EXISTS `gate_unclaimed_record_handling_method_idx` ON `gate_unclaimed_record` (`handling_method`);
