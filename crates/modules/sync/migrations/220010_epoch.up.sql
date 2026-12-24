-- Номер данных магазина (ADR-0068): меняется при восстановлении из резервной копии. Компьютер с прежним номером не
-- отправляет старые изменения поверх восстановленных данных, а загружает их заново.
CREATE TABLE sync_epochs (
    tenant_id   uuid PRIMARY KEY REFERENCES tenants ON DELETE CASCADE,
    epoch       uuid NOT NULL,
    restored_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sync_epochs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sync_epochs USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE sync_state ADD COLUMN epoch uuid;
