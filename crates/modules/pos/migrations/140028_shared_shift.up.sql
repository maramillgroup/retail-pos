-- Общая смена (ADR-0141): в неё продают все устройства магазина; own_till — смена отдельной кассы, только одного устройства.
-- Закрытые раньше смены были у каждого устройства свои; открытые сейчас становятся общими.
ALTER TABLE shifts ADD COLUMN own_till boolean NOT NULL DEFAULT true;
ALTER TABLE shifts ALTER COLUMN own_till SET DEFAULT false;
DO $$
BEGIN
    -- Каждая база делает это сама: в обмен не попадает.
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE shifts SET own_till = false WHERE status = 'open';
    PERFORM set_config('retail.sync_quiet', '', true);
END $$;
CREATE INDEX shifts_open_store ON shifts (store_id) WHERE status = 'open';
