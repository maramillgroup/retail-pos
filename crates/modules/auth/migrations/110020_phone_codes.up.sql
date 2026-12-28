-- Код подключения личного телефона сотрудника (ADR-0117): у сотрудника действует один, новый заменяет прежний.
CREATE TABLE phone_codes (
    user_id     uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    store_id    uuid NOT NULL REFERENCES stores ON DELETE CASCADE,
    -- SHA-256 от соли и кода; сам код не хранится.
    salt        uuid NOT NULL,
    code_hash   text NOT NULL,
    failed      smallint NOT NULL DEFAULT 0,
    expires_at  timestamptz NOT NULL,
    created_by  uuid NOT NULL REFERENCES users ON DELETE CASCADE
);
CREATE INDEX phone_codes_tenant ON phone_codes (tenant_id);
ALTER TABLE phone_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON phone_codes USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
