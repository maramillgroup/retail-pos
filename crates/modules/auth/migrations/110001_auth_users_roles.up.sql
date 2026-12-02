-- Модуль auth: роли и права, сотрудники (учётные поля), бейджи (ТЗ 5.1, 6.2). Кадровые поля — staff_profiles (staff).

CREATE TABLE roles (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    code         text NOT NULL CHECK (code IN ('owner', 'manager', 'seller', 'custom')),
    name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    home_blocks  text[] NOT NULL DEFAULT '{}',
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   uuid,
    version      integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, name)
);
-- Встроенные роли — по одной на магазин.
CREATE UNIQUE INDEX roles_builtin ON roles (tenant_id, code) WHERE code <> 'custom';

CREATE TABLE role_permissions (
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    role_id      uuid NOT NULL REFERENCES roles ON DELETE CASCADE,
    permission   text NOT NULL,
    scope        text NOT NULL DEFAULT 'all' CHECK (scope IN ('own', 'all')),
    require_pin  boolean NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   uuid,
    version      integer NOT NULL DEFAULT 1,
    PRIMARY KEY (role_id, permission)
);

CREATE TABLE users (
    id                    uuid PRIMARY KEY,
    tenant_id             uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    last_name             text CHECK (char_length(last_name) <= 60),
    first_name            text NOT NULL CHECK (char_length(first_name) BETWEEN 1 AND 60),
    phone                 text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
    role_id               uuid NOT NULL REFERENCES roles ON DELETE RESTRICT,
    pin_hash              text NOT NULL,
    pin_temporary         boolean NOT NULL DEFAULT true,
    pin_failed_count      smallint NOT NULL DEFAULT 0,
    pin_locked_until      timestamptz,
    email                 text,
    password_hash         text,
    access_closed_at      timestamptz,
    access_closed_reason  text,
    created_at            timestamptz NOT NULL DEFAULT now(),
    created_by            uuid,
    updated_at            timestamptz NOT NULL DEFAULT now(),
    updated_by            uuid,
    version               integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, phone),
    CHECK ((email IS NULL) = (password_hash IS NULL))
);
-- Вход владельца на новом устройстве идёт по e-mail, поэтому e-mail уникален во всей системе.
CREATE UNIQUE INDEX users_email ON users (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX users_tenant ON users (tenant_id);

CREATE TABLE badges (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id     uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    code        text NOT NULL CHECK (code ~ '^B[0-9A-Z]{11}$'),
    issued_at   timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, code)
);
-- У сотрудника один действующий бейдж.
CREATE UNIQUE INDEX badges_one_active ON badges (user_id) WHERE revoked_at IS NULL;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['roles', 'role_permissions', 'users', 'badges']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;

-- Поиск владельца по e-mail при регистрации нового компьютера, до того как известен магазин (ADR-0009).
CREATE FUNCTION auth_owner_lookup(p_email text)
RETURNS TABLE (tenant_id uuid, user_id uuid, password_hash text, access_closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT u.tenant_id, u.id, u.password_hash, u.access_closed_at
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE lower(u.email) = lower(p_email) AND r.code = 'owner'
$$;
GRANT EXECUTE ON FUNCTION auth_owner_lookup(text) TO retail_app;
