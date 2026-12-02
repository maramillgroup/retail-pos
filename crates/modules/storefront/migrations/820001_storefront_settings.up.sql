-- Модуль storefront (этап 2), в этапе 1 — только таблицы (ТЗ 6.11, ADR-0007).
CREATE TABLE storefront_settings (
    tenant_id   uuid PRIMARY KEY REFERENCES tenants ON DELETE RESTRICT,
    domain      text,
    theme       jsonb NOT NULL DEFAULT '{}',
    published   boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1
);

CREATE TABLE carts (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    session_id  text NOT NULL,
    lines       jsonb NOT NULL DEFAULT '[]',
    expires_at  timestamptz NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, session_id)
);

ALTER TABLE storefront_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON storefront_settings USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
ALTER TABLE carts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON carts USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
