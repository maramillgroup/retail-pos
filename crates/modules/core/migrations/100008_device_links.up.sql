-- Связь компьютеров магазина (ADR-0062): каждый раз в несколько секунд сообщает серверу учёта, что он на связи, открыта ли
-- на нём смена и идёт ли полная инвентаризация, и получает то же о других. На сервере — строка на компьютер; на ПК —
-- копия чужих строк и своя (`own`) со временем последнего удачного обмена. Между базами не копируется.
CREATE TABLE device_links (
    device_id   uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    store_id    uuid NOT NULL REFERENCES stores ON DELETE CASCADE,
    name        text NOT NULL,
    own         boolean NOT NULL DEFAULT false,
    seen_at     timestamptz NOT NULL,
    shift_open  boolean NOT NULL,
    full_number integer
);
CREATE INDEX device_links_store ON device_links (store_id);
ALTER TABLE device_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON device_links USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
