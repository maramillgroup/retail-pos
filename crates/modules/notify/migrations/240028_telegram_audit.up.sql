-- «Telegram подключён» — в журнал действий (ADR-0135): код приходит боту, сотрудника знает только эта функция.
CREATE OR REPLACE FUNCTION notify_telegram_bind(p_code text, p_chat bigint, p_name text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    c notify_telegram_codes%ROWTYPE;
    who text;
    role_name text;
BEGIN
    DELETE FROM notify_telegram_codes WHERE expires_at < now();
    DELETE FROM notify_telegram_codes WHERE code = p_code RETURNING * INTO c;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    INSERT INTO notify_telegram (user_id, tenant_id, chat_id, name) VALUES (c.user_id, c.tenant_id, p_chat, p_name)
    ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, name = EXCLUDED.name, linked_at = now();
    SELECT u.first_name, r.name INTO who, role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = c.user_id;
    INSERT INTO audit_log (id, tenant_id, user_id, entity, entity_id, action, confirmed_by, diff)
    VALUES (gen_random_uuid(), c.tenant_id, c.user_id, 'notify_settings', c.user_id, 'update', 'none',
            jsonb_build_object('role', role_name, 'event', 'telegram', 'on', true));
    RETURN coalesce(who, '');
END;
$$;
