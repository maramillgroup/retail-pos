-- Подтверждение операций по Face ID (ADR-0096 п. 7).
-- Задание на вход не подходит для подтверждения, и наоборот.
ALTER TABLE face_challenges ADD COLUMN confirms boolean NOT NULL DEFAULT false;

-- Телефон узнал владельца ключа: код, которым операция подтверждается в ближайшие минуты. Действует только у того
-- сотрудника, кто вошёл, на том же телефоне и пока ключ этого владельца включён.
CREATE TABLE face_confirms (
    code        text PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    device_id   uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
    session_user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at  timestamptz NOT NULL
);
CREATE INDEX face_confirms_device_idx ON face_confirms (device_id);
ALTER TABLE face_confirms ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON face_confirms USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
