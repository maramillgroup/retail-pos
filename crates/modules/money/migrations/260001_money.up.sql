-- Модуль money (ТЗ §6.7, §9.5; ADR-0067): расходы магазина и закрытые месяцы. Списания и изъятия из кассы здесь не
-- повторяются: раздел «Деньги» читает их из documents и cash_operations (ADR-0067, «Устройство»).
CREATE TABLE expenses (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id            uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    expense_date        date NOT NULL,
    -- В расходы какого месяца входит (вопрос 165): зарплата за ноябрь, выплаченная 5 декабря, — ноябрь.
    for_month           date NOT NULL CHECK (extract(day FROM for_month) = 1),
    category_id         uuid NOT NULL REFERENCES expense_categories ON DELETE RESTRICT,
    amount              bigint NOT NULL CHECK (amount > 0),
    -- cash — из кассы (есть изъятие), own — наличные не из кассы, bank — счёт (вопрос 162).
    method              text NOT NULL CHECK (method IN ('cash', 'own', 'bank')),
    cash_operation_id   uuid,
    -- Доставка, привязанная к приёмке: сумма — в себестоимости партий, а не в расходах месяца (ТЗ §7.3).
    receipt_doc_id      uuid REFERENCES documents ON DELETE RESTRICT,
    -- Доля на уже проданные единицы — в себестоимость продаж месяца расхода; неделимый остаток — в расход «Доставка».
    delivery_to_cogs    bigint NOT NULL DEFAULT 0 CHECK (delivery_to_cogs >= 0),
    delivery_residual   bigint NOT NULL DEFAULT 0,
    -- Месяц приёмки; если он уже закрыт — месяц расхода.
    residual_month      date,
    source              text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'payroll')),
    source_id           uuid,
    comment             text CHECK (char_length(comment) <= 500),
    attachment_file_id  uuid REFERENCES files ON DELETE RESTRICT,
    currency            char(3) NOT NULL,
    fx_rate             numeric(18, 8) NOT NULL DEFAULT 1,
    created_at          timestamptz NOT NULL DEFAULT now(),
    created_by          uuid,
    updated_at          timestamptz NOT NULL DEFAULT now(),
    updated_by          uuid,
    version             integer NOT NULL DEFAULT 1,
    CHECK ((method = 'cash') = (cash_operation_id IS NOT NULL)),
    CHECK (receipt_doc_id IS NOT NULL OR (delivery_to_cogs = 0 AND delivery_residual = 0))
);
CREATE INDEX expenses_store_date ON expenses (store_id, expense_date DESC);
CREATE INDEX expenses_store_month ON expenses (store_id, for_month);
CREATE INDEX expenses_receipt ON expenses (receipt_doc_id) WHERE receipt_doc_id IS NOT NULL;

-- «Повторять каждый месяц» (вопрос 161): программа только напоминает, расход вносит человек.
CREATE TABLE expense_plans (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id     uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    category_id  uuid NOT NULL REFERENCES expense_categories ON DELETE RESTRICT,
    amount       bigint NOT NULL CHECK (amount > 0),
    method       text NOT NULL CHECK (method IN ('cash', 'own', 'bank')),
    comment      text CHECK (char_length(comment) <= 500),
    -- День месяца; в коротком месяце — последний день.
    day          smallint NOT NULL CHECK (day BETWEEN 1 AND 31),
    -- Первый месяц, за который напоминать.
    since        date NOT NULL CHECK (extract(day FROM since) = 1),
    stopped_at   timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid
);
-- Ответ на напоминание: один на месяц, на каком бы компьютере его ни дали.
CREATE TABLE expense_plan_months (
    plan_id     uuid NOT NULL REFERENCES expense_plans ON DELETE CASCADE,
    month       date NOT NULL CHECK (extract(day FROM month) = 1),
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    -- Пусто — «Пропустить».
    expense_id  uuid REFERENCES expenses ON DELETE CASCADE,
    PRIMARY KEY (plan_id, month)
);

CREATE TABLE month_closings (
    store_id      uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    month         date NOT NULL CHECK (extract(day FROM month) = 1),
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    closed_at     timestamptz NOT NULL,
    closed_by     uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    pnl_snapshot  jsonb NOT NULL,
    PRIMARY KEY (store_id, month)
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['expenses', 'expense_plans', 'expense_plan_months', 'month_closings']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
        PERFORM sync_track(t);
    END LOOP;
END $$;
