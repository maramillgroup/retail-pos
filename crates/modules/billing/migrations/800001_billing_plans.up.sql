-- Модуль billing (этап 2), в этапе 1 — только таблицы (ТЗ 6.11, ADR-0007).
-- tenant_plans — общий справочник тарифов, не данные магазина: без tenant_id и RLS.
CREATE TABLE tenant_plans (
    id          uuid PRIMARY KEY,
    code        text NOT NULL UNIQUE,
    limits      jsonb NOT NULL DEFAULT '{}',
    price       bigint NOT NULL CHECK (price >= 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1
);
REVOKE INSERT, UPDATE, DELETE ON tenant_plans FROM retail_app;

CREATE TABLE subscriptions (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    plan_id       uuid NOT NULL REFERENCES tenant_plans ON DELETE RESTRICT,
    status        text NOT NULL CHECK (status IN ('trial', 'active', 'grace', 'read_only', 'closed')),
    period_start  date NOT NULL,
    period_end    date NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    created_by    uuid,
    updated_at    timestamptz NOT NULL DEFAULT now(),
    updated_by    uuid,
    version       integer NOT NULL DEFAULT 1
);

CREATE TABLE invoices (
    id               uuid PRIMARY KEY,
    tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    subscription_id  uuid REFERENCES subscriptions ON DELETE RESTRICT,
    number           integer NOT NULL,
    amount           bigint NOT NULL CHECK (amount >= 0),
    currency         char(3) NOT NULL,
    status           text NOT NULL CHECK (status IN ('issued', 'paid', 'void')),
    paid_at          timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    created_by       uuid,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    updated_by       uuid,
    version          integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, number)
);

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subscriptions USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
