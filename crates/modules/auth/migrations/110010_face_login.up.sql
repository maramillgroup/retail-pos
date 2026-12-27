-- Вход на телефоне по Face ID (ADR-0096). Ключ телефона: закрытая часть не покидает телефон, здесь — открытая.
-- На одном телефоне ключ один: Face ID узнаёт владельца телефона, а не сотрудника магазина.
CREATE TABLE face_keys (
    device_id      uuid PRIMARY KEY REFERENCES devices ON DELETE CASCADE,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    credential_id  text NOT NULL,
    -- Точка P-256 без сжатия, 65 байт.
    public_key     bytea NOT NULL CHECK (octet_length(public_key) = 65),
    -- Адрес страницы, на которой ключ создан: на другом адресе он не действует.
    origin         text NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE face_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON face_keys USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Одноразовое задание телефону: подписанный ответ принимается один раз. user_id — включение, пусто — вход.
CREATE TABLE face_challenges (
    device_id   uuid PRIMARY KEY REFERENCES devices ON DELETE CASCADE,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    user_id     uuid REFERENCES users ON DELETE CASCADE,
    challenge   text NOT NULL,
    expires_at  timestamptz NOT NULL
);
ALTER TABLE face_challenges ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON face_challenges USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- PIN-код сбросили или доступ закрыли — ключ удаляется. Триггером: на сервер это приходит и обменом с компьютера.
CREATE FUNCTION face_keys_drop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM face_keys WHERE user_id = NEW.id;
    RETURN NULL;
END $$;
CREATE TRIGGER face_keys_drop AFTER UPDATE ON users FOR EACH ROW
    WHEN ((NEW.pin_temporary AND NEW.pin_hash IS DISTINCT FROM OLD.pin_hash)
        OR (NEW.access_closed_at IS NOT NULL AND OLD.access_closed_at IS NULL))
    EXECUTE FUNCTION face_keys_drop();
