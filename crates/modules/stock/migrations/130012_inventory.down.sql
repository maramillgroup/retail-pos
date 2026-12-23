DROP TABLE inventory_reviews, inventory_results, inventory_regrade_off, inventory_scans, inventory_counts, inventory_counters;
DROP INDEX documents_one_full_inventory;
ALTER TABLE documents DROP CONSTRAINT documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check CHECK (status IN ('draft', 'counting', 'posted'));
