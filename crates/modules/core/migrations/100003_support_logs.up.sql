-- Журнал приложения ПК, отправленный в поддержку (замечание 74 к b1.2): без ПДн, PIN-кодов, токенов и паролей
-- (ADR-0002); хранится 30 дней.
CREATE TABLE support_logs (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    device_id    uuid,
    user_id      uuid,
    app_version  text NOT NULL CHECK (char_length(app_version) <= 40),
    platform     text NOT NULL CHECK (char_length(platform) <= 40),
    body         text NOT NULL CHECK (octet_length(body) <= 524288),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_logs_created ON support_logs (created_at);
ALTER TABLE support_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_logs USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
