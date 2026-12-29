CREATE OR REPLACE FUNCTION notify_telegram_bind(p_code text, p_chat bigint, p_name text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    c notify_telegram_codes%ROWTYPE;
    who text;
BEGIN
    DELETE FROM notify_telegram_codes WHERE expires_at < now();
    DELETE FROM notify_telegram_codes WHERE code = p_code RETURNING * INTO c;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    INSERT INTO notify_telegram (user_id, tenant_id, chat_id, name) VALUES (c.user_id, c.tenant_id, p_chat, p_name)
    ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, name = EXCLUDED.name, linked_at = now();
    SELECT first_name INTO who FROM users WHERE id = c.user_id;
    RETURN coalesce(who, '');
END;
$$;
