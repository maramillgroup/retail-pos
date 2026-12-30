-- Документ проводят один раз (ADR-0137): компьютер, который сейчас проводит, отменяет или удаляет документ, отмечается
-- на сервере учёта. Только там, на компьютеры не передаётся.
CREATE TABLE document_claims (
    document_id uuid PRIMARY KEY REFERENCES documents ON DELETE CASCADE,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    device_id   uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
    at          timestamptz NOT NULL
);
ALTER TABLE document_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_claims
    USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON document_claims TO retail_app;
