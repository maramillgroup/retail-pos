-- Запрос разрешения на телефон (ADR-0121): спрашивают один раз, отвечает первый из тех, кому это разрешено.
CREATE TABLE permission_asks (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    device_id   uuid NOT NULL,
    asked_by    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    permission  text NOT NULL,
    title       text NOT NULL,
    lines       jsonb NOT NULL DEFAULT '[]',
    -- Разрешают эту сумму и меньше; пусто — у действия суммы нет.
    amount      bigint CHECK (amount >= 0),
    percent_bp  integer CHECK (percent_bp >= 0),
    asked_at    timestamptz NOT NULL,
    status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'allowed', 'refused', 'cancelled')),
    decided_by  uuid REFERENCES users ON DELETE CASCADE,
    -- Чем подтвердил свой ответ: `badge` или `pin`.
    decided_via text,
    decided_at  timestamptz,
    used_at     timestamptz
);
CREATE INDEX permission_asks_tenant ON permission_asks (tenant_id, asked_at);
ALTER TABLE permission_asks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permission_asks USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
