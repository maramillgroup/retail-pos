-- Доставка, распределённая по партиям приёмки (ТЗ §7.3, ADR-0067): строка на расход и партию. Сумма unit_extra по партии
-- и есть batches.unit_extra — складываются строки, поэтому доставка с двух компьютеров не затирается (ADR-0063).
CREATE TABLE batch_deliveries (
    -- Расход модуля money; склад от него не зависит, поэтому без внешнего ключа.
    expense_id  uuid NOT NULL,
    batch_id    uuid NOT NULL REFERENCES batches ON DELETE RESTRICT,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    unit_extra  bigint NOT NULL CHECK (unit_extra >= 0),
    -- Остаток партии в момент привязки: пока партия не двигалась, доставку можно исправить (вопрос 163).
    qty         integer NOT NULL CHECK (qty >= 0),
    -- Когда привязали: движения позже уже идут с новой себестоимостью единицы.
    at          timestamptz NOT NULL,
    PRIMARY KEY (expense_id, batch_id)
);
CREATE INDEX batch_deliveries_batch ON batch_deliveries (batch_id);
ALTER TABLE batch_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON batch_deliveries USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
