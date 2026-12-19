-- Модуль pos (ТЗ §6.6, §9.1; ADR-0038): смены, сотрудники на смене, чеки продажи и возврата, оплаты, внесение и
-- изъятие. Пишет только pos; деньги и персонал читают через его публичный API (ТЗ §3.7).

CREATE TABLE shifts (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id        uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    device_id       uuid NOT NULL REFERENCES devices ON DELETE RESTRICT,
    number          integer NOT NULL,
    opened_at       timestamptz NOT NULL,
    opened_by       uuid NOT NULL,
    closed_at       timestamptz,
    closed_by       uuid,
    cash_start      bigint NOT NULL CHECK (cash_start >= 0),
    cash_expected   bigint,
    cash_counted    bigint CHECK (cash_counted >= 0),
    cash_diff       bigint,
    cash_next       bigint CHECK (cash_next >= 0),
    diff_reason_id  uuid REFERENCES reasons ON DELETE RESTRICT,
    diff_comment    text CHECK (char_length(diff_comment) <= 300),
    -- Без модуля ККМ — Z-отчёт внешней кассы вручную (ADR-0029, ADR-0038 п. 6).
    z_number        text CHECK (char_length(z_number) <= 40),
    z_sum           bigint,
    kkm_shift_no    text,
    z_report        jsonb,
    status          text NOT NULL CHECK (status IN ('open', 'closed')),
    UNIQUE (store_id, number),
    CHECK (cash_diff IS NULL OR cash_diff = 0 OR diff_reason_id IS NOT NULL)
);
-- На кассе одна открытая смена.
CREATE UNIQUE INDEX shifts_one_open ON shifts (device_id) WHERE status = 'open';

CREATE TABLE shift_staff (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    shift_id      uuid NOT NULL REFERENCES shifts ON DELETE RESTRICT,
    user_id       uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    started_at    timestamptz NOT NULL,
    ended_at      timestamptz,
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin'))
);
-- Одна открытая запись на сотрудника.
CREATE UNIQUE INDEX shift_staff_one_open ON shift_staff (user_id) WHERE ended_at IS NULL;

CREATE TABLE pos_counters (
    tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id   uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    kind       text NOT NULL CHECK (kind IN ('shift', 'check')),
    last       integer NOT NULL,
    PRIMARY KEY (store_id, kind)
);

-- Чек: id создаёт компьютер кассы (повторная отправка — тот же чек), номер — сервер (ADR-0038 п. 2).
CREATE TABLE pos_checks (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id            uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    shift_id            uuid NOT NULL REFERENCES shifts ON DELETE RESTRICT,
    device_id           uuid NOT NULL REFERENCES devices ON DELETE RESTRICT,
    kind                text NOT NULL CHECK (kind IN ('sale', 'return')),
    number              integer,
    at                  timestamptz NOT NULL,
    status              text NOT NULL CHECK (status IN ('held', 'paid', 'fiscalized', 'fiscal_error')),
    cashier_id          uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    seller_id           uuid REFERENCES users ON DELETE RESTRICT,
    customer_id         uuid,
    channel             text NOT NULL DEFAULT 'store' CHECK (channel IN ('store', 'instagram', 'whatsapp', 'site')),
    original_check_id   uuid REFERENCES pos_checks ON DELETE RESTRICT,
    return_reason_id    uuid REFERENCES reasons ON DELETE RESTRICT,
    return_reason_text  text CHECK (char_length(return_reason_text) <= 200),
    subtotal            bigint NOT NULL,
    discount_total      bigint NOT NULL CHECK (discount_total >= 0),
    total               bigint NOT NULL,
    cost_total          bigint NOT NULL DEFAULT 0,
    -- Без модуля ККМ — номер фискального чека внешней кассы вручную, необязательно (ADR-0038 п. 6).
    fiscal_number       text CHECK (char_length(fiscal_number) <= 60),
    fiscal_offline      boolean NOT NULL DEFAULT false,
    fiscal_url          text,
    synced_at           timestamptz,
    currency            char(3) NOT NULL,
    fx_rate             numeric(18, 8) NOT NULL DEFAULT 1,
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (store_id, number),
    CHECK (total = subtotal - discount_total),
    CHECK (status = 'held' OR number IS NOT NULL),
    CHECK (kind = 'sale' OR original_check_id IS NOT NULL)
);
CREATE INDEX pos_checks_store_at ON pos_checks (store_id, at);
CREATE INDEX pos_checks_shift ON pos_checks (shift_id);
CREATE INDEX pos_checks_original ON pos_checks (original_check_id) WHERE original_check_id IS NOT NULL;

CREATE TABLE pos_check_lines (
    id               uuid PRIMARY KEY,
    tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    check_id         uuid NOT NULL REFERENCES pos_checks ON DELETE CASCADE,
    line_no          smallint NOT NULL,
    sku_id           uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty              integer NOT NULL CHECK (qty > 0),
    price            bigint NOT NULL CHECK (price >= 0),
    discount_amount  bigint NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    promotion_id     uuid,
    discount_kind    text CHECK (discount_kind IN ('promo', 'birthday', 'manual')),
    amount           bigint NOT NULL,
    cost_amount      bigint NOT NULL DEFAULT 0,
    ntin             text,
    marking_code     text,
    returned_qty     integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0 AND returned_qty <= qty),
    -- Возврат: строка чека продажи, которую возвращают.
    original_line_id uuid REFERENCES pos_check_lines ON DELETE RESTRICT,
    -- Продажа без остатка: кто одобрил PIN-кодом (ADR-0038 п. 8).
    no_stock_approved_by uuid REFERENCES users ON DELETE RESTRICT,
    UNIQUE (check_id, line_no),
    CHECK (amount = qty * price - discount_amount)
);

CREATE TABLE pos_check_payments (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    check_id    uuid NOT NULL REFERENCES pos_checks ON DELETE CASCADE,
    method      text NOT NULL CHECK (method IN ('cash', 'card')),
    amount      bigint NOT NULL CHECK (amount > 0),
    cash_given  bigint,
    change      bigint
);

CREATE TABLE cash_operations (
    id             uuid PRIMARY KEY,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    shift_id       uuid NOT NULL REFERENCES shifts ON DELETE RESTRICT,
    kind           text NOT NULL CHECK (kind IN ('in', 'out')),
    amount         bigint NOT NULL CHECK (amount > 0),
    reason_id      uuid NOT NULL REFERENCES reasons ON DELETE RESTRICT,
    comment        text CHECK (char_length(comment) <= 300),
    expense_id     uuid,
    user_id        uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    confirmed_by   text NOT NULL CHECK (confirmed_by IN ('badge', 'pin', 'none')),
    fiscal_number  text,
    at             timestamptz NOT NULL
);
CREATE INDEX cash_operations_shift ON cash_operations (shift_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['shifts', 'shift_staff', 'pos_counters', 'pos_checks', 'pos_check_lines', 'pos_check_payments', 'cash_operations']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;
