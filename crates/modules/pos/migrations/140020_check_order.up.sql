-- Чек, которым выдан заказ онлайн (модуль sales; ADR-0072). Внешнего ключа нет: таблица заказов — другого модуля, а
-- обмен может принести чек раньше заказа.
ALTER TABLE pos_checks ADD COLUMN order_id uuid;
CREATE INDEX pos_checks_order ON pos_checks (order_id) WHERE order_id IS NOT NULL;
ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_channel_check;
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_channel_check
    CHECK (channel IN ('store', 'phone', 'whatsapp', 'instagram', 'kaspi', 'other', 'site'));
