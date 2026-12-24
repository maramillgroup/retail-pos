DROP TRIGGER sync_capture ON batch_deliveries;
ALTER TABLE sync_state DROP COLUMN links_at, DROP COLUMN pulled_at;
