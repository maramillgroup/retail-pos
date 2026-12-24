-- Операция, которую сервер не принял, откладывается и не держит остальные (ADR-0063). Строки одной операции — по xid.
ALTER TABLE sync_log ADD COLUMN held_until timestamptz, ADD COLUMN held_error text;
CREATE INDEX sync_log_held ON sync_log (held_until) WHERE held_until IS NOT NULL;

-- Остатки каждый считает по движениям: готовое число на сервер не уходит.
DROP TRIGGER IF EXISTS sync_capture ON stock_balances;
DELETE FROM sync_log WHERE tbl = 'stock_balances';
