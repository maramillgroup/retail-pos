DROP INDEX shifts_open;
CREATE UNIQUE INDEX shifts_one_open ON shifts (device_id) WHERE status = 'open';
ALTER TABLE shifts DROP COLUMN late_at, DROP COLUMN late_cash;
DROP TABLE shift_moves;
