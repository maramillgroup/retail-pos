SELECT sync_track('stock_balances');
DROP INDEX sync_log_held;
ALTER TABLE sync_log DROP COLUMN held_until, DROP COLUMN held_error;
