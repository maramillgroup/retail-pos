-- Акции (ТЗ §6.6 promotions, promotion_items; §7.5; ADR-0065). Продажи по акции — строки чеков с promotion_id (pos).
CREATE TABLE promotions (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    kind         text NOT NULL CHECK (kind IN ('percent', 'amount', 'fixed_price', 'second_item', 'check_sum', 'birthday')),
    -- Сотые доли процента; суммы — в сотых долях валюты магазина.
    percent_bp   integer CHECK (percent_bp BETWEEN 1 AND 10000),
    money        bigint CHECK (money > 0),
    check_from   bigint CHECK (check_from > 0),
    window_days  smallint CHECK (window_days BETWEEN 0 AND 30),
    signup_days  smallint CHECK (signup_days BETWEEN 0 AND 365),
    scope        text NOT NULL CHECK (scope IN ('items', 'all')),
    starts_on    date NOT NULL,
    ends_on      date,
    -- Завершена досрочно.
    archived_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   uuid,
    version      integer NOT NULL DEFAULT 1,
    -- «По» не раньше «С» проверяет сервис: при обмене даты могут прийти с разных компьютеров (ADR-0063). Вид акции после
    -- создания не меняется, поэтому поля вида проверяет база.
    CHECK ((kind IN ('amount', 'fixed_price')) = (money IS NOT NULL)),
    CHECK ((kind IN ('amount', 'fixed_price')) = (percent_bp IS NULL)),
    CHECK ((kind = 'check_sum') = (check_from IS NOT NULL)),
    CHECK ((kind = 'birthday') = (window_days IS NOT NULL AND signup_days IS NOT NULL)),
    CHECK (scope = 'all' OR kind NOT IN ('check_sum', 'birthday'))
);
CREATE INDEX promotions_tenant ON promotions (tenant_id, starts_on);

CREATE TABLE promotion_items (
    promotion_id  uuid NOT NULL REFERENCES promotions ON DELETE CASCADE,
    product_id    uuid NOT NULL REFERENCES products ON DELETE CASCADE,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    PRIMARY KEY (promotion_id, product_id)
);
CREATE INDEX promotion_items_product ON promotion_items (product_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['promotions', 'promotion_items']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;
