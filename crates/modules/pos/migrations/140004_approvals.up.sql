-- Подтверждения до оплаты (замечания 424, 434, 435; ADR-0054): ручная скидка и продажа без остатка проверяются сервером
-- в окне подтверждения. Запись действует только на этот чек; PIN-код не хранится. Чека в базе ещё может не быть,
-- поэтому ссылки на pos_checks нет.
CREATE TABLE pos_approvals (
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    check_id      uuid NOT NULL,
    kind          text NOT NULL CHECK (kind IN ('discount', 'no_stock')),
    sku_id        uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty           integer NOT NULL CHECK (qty > 0),
    -- Скидка на строку, на которую дано согласие; у продажи без остатка — 0.
    discount      bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
    approved_by   uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin')),
    at            timestamptz NOT NULL,
    PRIMARY KEY (check_id, kind, sku_id)
);
ALTER TABLE pos_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_approvals USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
