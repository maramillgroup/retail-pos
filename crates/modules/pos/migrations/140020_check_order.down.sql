ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_channel_check;
UPDATE pos_checks SET channel = 'store' WHERE channel IN ('phone', 'kaspi', 'other');
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_channel_check
    CHECK (channel IN ('store', 'instagram', 'whatsapp', 'site'));
DROP INDEX IF EXISTS pos_checks_order;
ALTER TABLE pos_checks DROP COLUMN order_id;
