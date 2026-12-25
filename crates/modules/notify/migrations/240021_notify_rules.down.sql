DROP FUNCTION notify_due_tenants(integer);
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
    WHERE n.telegram AND n.at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM notify_telegram_sent s WHERE s.notification_id = n.id)
    ORDER BY n.at
    LIMIT p_limit;
$$;
DROP TABLE notify_digest;
DROP TABLE notify_rules;
DROP INDEX notifications_due;
ALTER TABLE notifications DROP COLUMN due, DROP COLUMN till;
UPDATE notifications SET section = 'pos' WHERE section = 'orders';
UPDATE notifications SET level = 'info' WHERE level IN ('control', 'confirm');
ALTER TABLE notifications DROP CONSTRAINT notifications_level_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_level_check CHECK (level IN ('error', 'warning', 'info'));
ALTER TABLE notifications DROP CONSTRAINT notifications_section_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_section_check CHECK (section IN ('pos', 'stock', 'staff', 'system'));
