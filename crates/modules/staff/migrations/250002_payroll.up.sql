-- Табель и зарплата (ТЗ §6.8, §9.7; ADR-0070). Часы и смены считаются из shift_staff модуля pos; здесь — только
-- исправления табеля, схемы оплаты, премии, удержания, выплаты и начисления закрытых месяцев.
CREATE TABLE pay_schemes (
    id                uuid PRIMARY KEY,
    tenant_id         uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id           uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    -- Действует с этого дня до начала следующей схемы.
    valid_from        date NOT NULL,
    shift_rate        bigint CHECK (shift_rate > 0),
    hour_rate         bigint CHECK (hour_rate > 0),
    monthly_salary    bigint CHECK (monthly_salary > 0),
    percent_bp        integer CHECK (percent_bp BETWEEN 1 AND 10000),
    -- С чьих продаж процент и план: own — личные, store — всего магазина (вопрос 191).
    percent_base      text NOT NULL DEFAULT 'own' CHECK (percent_base IN ('own', 'store')),
    plan_amount       bigint CHECK (plan_amount > 0),
    plan_bonus        bigint CHECK (plan_bonus > 0),
    plan_percent_bp   integer CHECK (plan_percent_bp BETWEEN 1 AND 10000),
    goods_percent_bp  integer CHECK (goods_percent_bp BETWEEN 1 AND 10000),
    goods_categories  uuid[] NOT NULL DEFAULT '{}',
    created_at        timestamptz NOT NULL DEFAULT now(),
    created_by        uuid
);
CREATE INDEX pay_schemes_user ON pay_schemes (user_id, valid_from);

-- Исправленный день табеля: действует вместо отметок кассы, сами отметки не меняются.
CREATE TABLE timesheet_days (
    user_id     uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    day         date NOT NULL,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    kind        text NOT NULL CHECK (kind IN ('work', 'sick', 'off')),
    started_at  time,
    ended_at    time,
    reason      text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 300),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    PRIMARY KEY (user_id, day),
    CHECK ((kind = 'work') = (started_at IS NOT NULL AND ended_at IS NOT NULL)),
    CHECK (ended_at > started_at)
);

CREATE TABLE payroll_entries (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id     uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    month       date NOT NULL CHECK (extract(day FROM month) = 1),
    entry_date  date NOT NULL,
    kind        text NOT NULL CHECK (kind IN ('shifts', 'hours', 'salary', 'sales_percent', 'plan_percent', 'plan_bonus',
                                              'goods_percent', 'bonus', 'deduction', 'advance', 'payout')),
    -- Со знаком: начислено — плюс, удержано и выплачено — минус.
    amount      bigint NOT NULL CHECK (amount <> 0),
    -- Начисление закрытого месяца: ставка и база расчёта.
    base        jsonb,
    method      text CHECK (method IN ('cash', 'own', 'bank')),
    comment     text CHECK (char_length(comment) <= 300),
    expense_id  uuid REFERENCES expenses ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    CHECK (kind NOT IN ('bonus') OR amount > 0),
    CHECK (kind NOT IN ('deduction', 'advance', 'payout') OR amount < 0),
    CHECK ((kind IN ('advance', 'payout')) = (expense_id IS NOT NULL))
);
CREATE INDEX payroll_entries_user ON payroll_entries (user_id, month);
CREATE INDEX payroll_entries_month ON payroll_entries (month);

-- Закрытый месяц зарплаты: начисления записаны в payroll_entries и больше не пересчитываются.
CREATE TABLE payroll_closings (
    tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    month      date NOT NULL CHECK (extract(day FROM month) = 1),
    closed_at  timestamptz NOT NULL DEFAULT now(),
    closed_by  uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    PRIMARY KEY (tenant_id, month)
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['pay_schemes', 'timesheet_days', 'payroll_entries', 'payroll_closings']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
        PERFORM sync_track(t);
    END LOOP;
END $$;
