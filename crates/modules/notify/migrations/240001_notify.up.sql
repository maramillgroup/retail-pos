-- Модуль notify (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046).

-- Уведомление сотруднику: строка на каждого получателя. source — событие, из-за которого оно создано
-- («pos.shift_diff:<id смены>»): повторная обработка того же события второго уведомления не создаёт.
CREATE TABLE notifications (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    store_id uuid REFERENCES stores ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    event text NOT NULL,
    section text NOT NULL CHECK (section IN ('pos', 'stock', 'staff', 'system')),
    level text NOT NULL CHECK (level IN ('error', 'warning', 'info')),
    title text NOT NULL,
    sub text NOT NULL DEFAULT '',
    object_kind text NOT NULL DEFAULT '',
    object_id uuid,
    source text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    -- Каналы получателя на момент события: в программе, системное уведомление компьютера, Telegram.
    in_app boolean NOT NULL DEFAULT true,
    desktop boolean NOT NULL DEFAULT false,
    telegram boolean NOT NULL DEFAULT false,
    UNIQUE (source, user_id)
);
CREATE INDEX notifications_user ON notifications (tenant_id, user_id, at DESC);
CREATE INDEX notifications_unread ON notifications (tenant_id, user_id) WHERE read_at IS NULL AND in_app;

-- Порог и уровень события — едины для всех ролей магазина (нет строки — по реестру программы).
CREATE TABLE notify_events (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    event text NOT NULL,
    threshold bigint,
    level text CHECK (level IN ('error', 'warning', 'info')),
    PRIMARY KEY (tenant_id, event)
);

-- Получает ли роль событие и по каким каналам (нет строки — по реестру программы).
CREATE TABLE notify_role_events (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    role_id uuid NOT NULL REFERENCES roles ON DELETE CASCADE,
    event text NOT NULL,
    receive boolean NOT NULL,
    in_app boolean NOT NULL DEFAULT true,
    desktop boolean NOT NULL DEFAULT true,
    telegram boolean NOT NULL DEFAULT true,
    PRIMARY KEY (role_id, event)
);

-- «Мои каналы» (личные): системные уведомления, тихие часы Telegram (минуты суток), привязка Telegram.
CREATE TABLE notify_user_prefs (
    user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    desktop boolean NOT NULL DEFAULT true,
    quiet_from integer NOT NULL DEFAULT 1320 CHECK (quiet_from BETWEEN 0 AND 1439),
    quiet_to integer NOT NULL DEFAULT 480 CHECK (quiet_to BETWEEN 0 AND 1439),
    telegram_chat_id bigint,
    telegram_name text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['notifications', 'notify_events', 'notify_role_events', 'notify_user_prefs'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
        -- Работа ПК без связи: изменения уходят на сервер учёта (ADR-0044 п. 1).
        PERFORM sync_track(t);
    END LOOP;
END;
$$;

-- Хранение 90 дней (ADR-0046 п. 6): очистка всех магазинов фоновой задачей сервера (RLS роли сервера её не пускает).
CREATE FUNCTION notify_cleanup(days integer) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    WITH d AS (DELETE FROM notifications WHERE at < now() - make_interval(days => days) RETURNING 1)
    SELECT count(*)::integer FROM d;
$$;
GRANT EXECUTE ON FUNCTION notify_cleanup(integer) TO retail_app;

-- Открытые смены всех магазинов с местными минутами суток и датой (событие «Смена не закрыта», ADR-0046).
CREATE FUNCTION notify_open_shifts()
RETURNS TABLE (tenant_id uuid, store_id uuid, shift_id uuid, number integer, opened_at timestamptz, local_minute integer, local_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT s.tenant_id, s.store_id, s.id, s.number, s.opened_at,
           (extract(hour FROM now() AT TIME ZONE t.timezone) * 60 + extract(minute FROM now() AT TIME ZONE t.timezone))::integer,
           (now() AT TIME ZONE t.timezone)::date
    FROM shifts s JOIN tenants t ON t.id = s.tenant_id
    WHERE s.status = 'open';
$$;
GRANT EXECUTE ON FUNCTION notify_open_shifts() TO retail_app;
