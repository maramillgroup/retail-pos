-- Модуль core: тенанты, магазины, устройства, настройки, файлы, аудит, модули, outbox (ТЗ 6.2, 6.13).
-- Изоляция магазинов: RLS по app.tenant_id для роли retail_app (ADR-0009).

GRANT USAGE ON SCHEMA public TO retail_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO retail_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Текущий магазин транзакции; NULL, если не задан (тогда строки магазинов не видны).
CREATE FUNCTION app_tenant() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION app_tenant() TO retail_app;

CREATE TABLE tenants (
    id            uuid PRIMARY KEY,
    name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    legal_form    text NOT NULL,
    legal_name    text NOT NULL CHECK (char_length(legal_name) <= 200),
    tax_id        text NOT NULL CHECK (char_length(tax_id) <= 20),
    tax_id_type   text NOT NULL,
    vat_payer     boolean NOT NULL DEFAULT false,
    vat_rate      numeric(5,2) CHECK (vat_rate BETWEEN 0 AND 100),
    bank_name     text,
    iban          varchar(34),
    bic           varchar(11),
    timezone      text NOT NULL,
    currency      char(3) NOT NULL,
    ui_lang       text NOT NULL DEFAULT 'ru' CHECK (ui_lang IN ('ru', 'kk')),
    receipt_lang  text NOT NULL DEFAULT 'ru' CHECK (receipt_lang IN ('ru', 'kk')),
    -- FK → tenant_plans добавит модуль billing в этапе 2 (ADR-0009).
    plan_id       uuid,
    status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
    country_code  char(2) NOT NULL,
    country_data  jsonb,
    created_at    timestamptz NOT NULL DEFAULT now(),
    created_by    uuid,
    updated_at    timestamptz NOT NULL DEFAULT now(),
    updated_by    uuid,
    version       integer NOT NULL DEFAULT 1
);
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants USING (id = app_tenant()) WITH CHECK (id = app_tenant());

CREATE TABLE stores (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    city          text NOT NULL,
    address       text,
    phone         text,
    whatsapp      text,
    instagram     text,
    work_hours    jsonb,
    logo_file_id  uuid,
    domain        text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    created_by    uuid,
    updated_at    timestamptz NOT NULL DEFAULT now(),
    updated_by    uuid,
    version       integer NOT NULL DEFAULT 1
);
CREATE INDEX stores_tenant ON stores (tenant_id);

CREATE TABLE devices (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id        uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    platform        text NOT NULL CHECK (platform IN ('windows', 'macos', 'android', 'ios')),
    app_version     text NOT NULL,
    token_hash      text NOT NULL,
    last_seen_at    timestamptz,
    receipt_series  text NOT NULL CHECK (receipt_series ~ '^[A-Z]{2}$'),
    revoked_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    created_by      uuid,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    updated_by      uuid,
    version         integer NOT NULL DEFAULT 1,
    UNIQUE (store_id, receipt_series)
);

CREATE TABLE settings (
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    key         text NOT NULL,
    value       jsonb NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    PRIMARY KEY (tenant_id, key)
);

-- Ссылка на users без FK: таблица users принадлежит модулю auth, который мигрирует позже (ADR-0009).
CREATE TABLE user_prefs (
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id     uuid NOT NULL,
    key         text NOT NULL,
    value       jsonb NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, key)
);

CREATE TABLE files (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    storage_key  text NOT NULL UNIQUE,
    mime         text NOT NULL,
    size_bytes   integer NOT NULL CHECK (size_bytes BETWEEN 0 AND 20971520),
    width        integer,
    height       integer,
    sha256       char(64) NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   uuid,
    version      integer NOT NULL DEFAULT 1
);

CREATE TABLE audit_log (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    at            timestamptz NOT NULL DEFAULT now(),
    user_id       uuid,
    device_id     uuid,
    entity        text NOT NULL,
    entity_id     uuid NOT NULL,
    action        text NOT NULL CHECK (action IN ('create', 'update', 'post', 'unpost', 'delete', 'login', 'print', 'export', 'view_pd')),
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin', 'none')),
    diff          jsonb,
    comment       text CHECK (char_length(comment) <= 500)
);
CREATE INDEX audit_log_entity ON audit_log (tenant_id, entity, entity_id, at);
-- Журнал только дополняется (ТЗ 4.3).
REVOKE UPDATE, DELETE ON audit_log FROM retail_app;

CREATE TABLE tenant_modules (
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    module_code  text NOT NULL,
    enabled      boolean NOT NULL,
    enabled_at   timestamptz,
    PRIMARY KEY (tenant_id, module_code)
);

CREATE TABLE outbox (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    event         text NOT NULL,
    payload       jsonb NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    processed_at  timestamptz,
    attempts      smallint NOT NULL DEFAULT 0
);
CREATE INDEX outbox_pending ON outbox (created_at) WHERE processed_at IS NULL;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['stores', 'devices', 'settings', 'user_prefs', 'files', 'audit_log', 'tenant_modules', 'outbox']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;

-- Поиск устройства по его id при входе, до того как известен магазин (ADR-0009).
CREATE FUNCTION core_device_lookup(p_device_id uuid)
RETURNS TABLE (tenant_id uuid, store_id uuid, token_hash text, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT d.tenant_id, d.store_id, d.token_hash, d.revoked_at FROM devices d WHERE d.id = p_device_id $$;
GRANT EXECUTE ON FUNCTION core_device_lookup(uuid) TO retail_app;
