-- Уведомления на заблокированный экран телефона (ADR-0104). Только на сервере учёта, между компьютерами не копируются.
-- Подписка — одна у телефона: чья она, решает тот, кто включил последним.
CREATE TABLE notify_push (
    device_id uuid PRIMARY KEY REFERENCES devices ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notify_push_sent (
    notification_id uuid NOT NULL REFERENCES notifications ON DELETE CASCADE,
    device_id uuid NOT NULL REFERENCES notify_push ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    PRIMARY KEY (notification_id, device_id)
);
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['notify_push', 'notify_push_sent'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END;
$$;

-- Что отправить на телефоны всех магазинов: непрочитанное, созданное после включения, выбранных категорий и не в тихие
-- часы (ошибки — всегда). Свои подтверждения создаются прочитанными и сюда не попадают.
CREATE FUNCTION notify_push_pending(p_limit integer)
RETURNS TABLE (id uuid, device_id uuid, endpoint text, p256dh text, auth text, event text, level text, title text, sub text,
               object_kind text, object_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT n.id, s.device_id, s.endpoint, s.p256dh, s.auth, n.event, n.level, n.title, n.sub, n.object_kind, n.object_id
    FROM notify_push s
    JOIN devices d ON d.id = s.device_id AND d.revoked_at IS NULL
    JOIN users u ON u.id = s.user_id AND u.access_closed_at IS NULL
    JOIN tenants t ON t.id = s.tenant_id
    LEFT JOIN notify_user_prefs p ON p.user_id = s.user_id
    LEFT JOIN notify_user_devices own ON p.differ AND own.user_id = s.user_id AND own.device_id = s.device_id
    CROSS JOIN LATERAL (SELECT coalesce(own.levels, p.levels) AS levels,
                               coalesce(own.quiet_from, p.quiet_from, 1320) AS q_from,
                               coalesce(own.quiet_to, p.quiet_to, 480) AS q_to,
                               (extract(hour FROM now() AT TIME ZONE t.timezone) * 60
                                + extract(minute FROM now() AT TIME ZONE t.timezone))::integer AS minute) m
    JOIN notifications n ON n.tenant_id = s.tenant_id AND n.user_id = s.user_id
    WHERE n.desktop AND n.read_at IS NULL AND n.due IS NULL
      AND n.at > greatest(s.created_at, now() - interval '1 day')
      AND (n.level = 'error'
           OR ((m.levels IS NULL OR CASE n.object_kind WHEN 'digest' THEN 'digest' ELSE n.level END = ANY (m.levels))
               AND NOT CASE WHEN m.q_from <= m.q_to THEN m.minute >= m.q_from AND m.minute < m.q_to
                            ELSE m.minute >= m.q_from OR m.minute < m.q_to END))
      AND NOT EXISTS (SELECT FROM notify_push_sent x WHERE x.notification_id = n.id AND x.device_id = s.device_id)
    ORDER BY n.at
    LIMIT p_limit;
$$;
GRANT EXECUTE ON FUNCTION notify_push_pending(integer) TO retail_app;

CREATE FUNCTION notify_push_mark(p_device uuid, p_ids uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    INSERT INTO notify_push_sent (notification_id, device_id, tenant_id)
    SELECT n.id, s.device_id, s.tenant_id
    FROM notify_push s JOIN notifications n ON n.id = ANY (p_ids) AND n.tenant_id = s.tenant_id
    WHERE s.device_id = p_device
    ON CONFLICT DO NOTHING;
$$;
GRANT EXECUTE ON FUNCTION notify_push_mark(uuid, uuid[]) TO retail_app;

-- Телефон отказался от уведомлений. Адрес сверяется: за время отправки телефон мог подписаться заново.
CREATE FUNCTION notify_push_drop(p_device uuid, p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DELETE FROM notify_push WHERE device_id = p_device AND endpoint = p_endpoint;
$$;
GRANT EXECUTE ON FUNCTION notify_push_drop(uuid, text) TO retail_app;
