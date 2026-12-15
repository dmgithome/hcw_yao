-- Withdraw the receipt writer together with the new scripts. Retain both receipt tables.
BEGIN IMMEDIATE;
DROP TRIGGER pda_apply_site_v1;
DROP TRIGGER inventory_apply_scan_v1;
COMMIT;
