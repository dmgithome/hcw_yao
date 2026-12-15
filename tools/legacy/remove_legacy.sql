-- Local compatibility test only. Leaves all original tables and business rows intact.
BEGIN IMMEDIATE;
DROP TRIGGER legacy_cancel_stats;
DROP TRIGGER legacy_apply_supplier;
DROP TRIGGER legacy_apply_transfer;
DROP TRIGGER legacy_apply_door;
DROP TRIGGER legacy_apply_inbound;
DROP TRIGGER legacy_apply_event;
DROP TRIGGER legacy_apply_source;
DROP VIEW legacy_return_check;
DROP VIEW legacy_source;
DROP VIEW legacy_return_tags;
-- Retain legacy_spd_inbox to preserve evidence for the next upgrade.
DROP VIEW legacy_supplier;
DROP VIEW legacy_transfer;
DROP VIEW legacy_door;
DROP VIEW legacy_inbound;
DROP VIEW legacy_event;
DROP INDEX legacy_door_key;
DROP INDEX legacy_order_number;
DROP INDEX legacy_door_time;
DROP INDEX legacy_event_time;
DROP INDEX legacy_event_tag_time;
COMMIT;
