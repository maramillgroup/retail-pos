-- Уведомления по типам (ADR-0084): разделы и типы события, периодичность, место показа «Касса», сводки.
ALTER TABLE notifications DROP CONSTRAINT notifications_section_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_section_check
    CHECK (section IN ('pos', 'orders', 'stock', 'staff', 'system'));
ALTER TABLE notifications DROP CONSTRAINT notifications_level_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_level_check
    CHECK (level IN ('error', 'warning', 'control', 'info', 'confirm'));
ALTER TABLE notifications ADD COLUMN till boolean NOT NULL DEFAULT false;
-- Ждёт сводки до этого времени; NULL — показано.
ALTER TABLE notifications ADD COLUMN due timestamptz;
CREATE INDEX notifications_due ON notifications (due) WHERE due IS NOT NULL;

-- Настройка события у роли (нет строки — по реестру программы). Прежняя notify_role_events не читается: в ней нет
-- периодичности и кассы, а сохранённые в ней каналы противоречат новым значениям по умолчанию.
CREATE TABLE notify_rules (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    role_id uuid NOT NULL REFERENCES roles ON DELETE CASCADE,
    event text NOT NULL,
    freq text NOT NULL CHECK (freq IN ('off', 'now', 'day', 'week', 'lead')),
    in_app boolean NOT NULL,
    till boolean NOT NULL,
    desktop boolean NOT NULL,
    telegram boolean NOT NULL,
    PRIMARY KEY (role_id, event)
);

-- Время сводок магазина: минуты суток и день недели (1 — понедельник).
CREATE TABLE notify_digest (
    tenant_id uuid PRIMARY KEY REFERENCES tenants ON DELETE CASCADE,
    minute integer NOT NULL CHECK (minute BETWEEN 0 AND 1439),
    weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7)
);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['notify_rules', 'notify_digest'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
        PERFORM sync_track(t);
    END LOOP;
END;
$$;

-- «Незакрытая смена» по умолчанию теперь в 21:30. Экран прежней версии сохранял и пороги, которых не меняли: 23:00 —
-- прежнее значение по умолчанию, а не выбор владельца.
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE notify_events SET threshold = NULL WHERE event = 'pos.shift_open' AND threshold = 1380;
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;

-- В Telegram не уходит то, что ждёт сводки.
CREATE OR REPLACE FUNCTION notify_telegram_pending(p_limit integer)
RETURNS TABLE (id uuid, tenant_id uuid, chat_id bigint, level text, title text, sub text, quiet boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT n.id, n.tenant_id, tg.chat_id, n.level, n.title, n.sub,
           CASE WHEN coalesce(p.quiet_from, 1320) = coalesce(p.quiet_to, 480) THEN false
                WHEN coalesce(p.quiet_from, 1320) < coalesce(p.quiet_to, 480)
                    THEN m.minute >= coalesce(p.quiet_from, 1320) AND m.minute < coalesce(p.quiet_to, 480)
                ELSE m.minute >= coalesce(p.quiet_from, 1320) OR m.minute < coalesce(p.quiet_to, 480) END
    FROM notifications n
    JOIN notify_telegram tg ON tg.user_id = n.user_id
    JOIN tenants t ON t.id = n.tenant_id
    LEFT JOIN notify_user_prefs p ON p.user_id = n.user_id
    CROSS JOIN LATERAL (SELECT (extract(hour FROM now() AT TIME ZONE t.timezone) * 60
                               + extract(minute FROM now() AT TIME ZONE t.timezone))::integer AS minute) m
    WHERE n.telegram AND n.due IS NULL AND n.at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM notify_telegram_sent s WHERE s.notification_id = n.id)
    ORDER BY n.at
    LIMIT p_limit;
$$;

-- Магазины, у которых пора собрать сводку. p_lag — на сколько минут позже срока: ПК ждёт, пока её соберёт сервер.
CREATE FUNCTION notify_due_tenants(p_lag integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT DISTINCT tenant_id FROM notifications WHERE due <= now() - make_interval(mins => p_lag);
$$;
GRANT EXECUTE ON FUNCTION notify_due_tenants(integer) TO retail_app;
