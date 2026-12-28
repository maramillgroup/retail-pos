-- Программа открыта на экране телефона — о событии говорит она сама, уведомление системы не отправляется (замечание
-- 1117). iPhone требует показывать каждое пришедшее сообщение, поэтому решает сервер, до отправки.
ALTER TABLE notify_push ADD COLUMN open_until timestamptz;

CREATE OR REPLACE FUNCTION notify_push_pending(p_limit integer)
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
    WHERE (s.open_until IS NULL OR s.open_until < now())
      AND n.desktop AND n.read_at IS NULL AND n.due IS NULL
      AND n.at > greatest(s.created_at, now() - interval '1 day')
      AND (n.level = 'error'
           OR ((m.levels IS NULL OR CASE n.object_kind WHEN 'digest' THEN 'digest' ELSE n.level END = ANY (m.levels))
               AND NOT CASE WHEN m.q_from <= m.q_to THEN m.minute >= m.q_from AND m.minute < m.q_to
                            ELSE m.minute >= m.q_from OR m.minute < m.q_to END))
      AND NOT EXISTS (SELECT FROM notify_push_sent x WHERE x.notification_id = n.id AND x.device_id = s.device_id)
    ORDER BY n.at
    LIMIT p_limit;
$$;
