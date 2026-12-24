-- Модуль assistant (ТЗ §6.9, §9.8; ADR-0069).

CREATE TABLE ai_dialogs (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
    -- chat — обычный диалог, receipt — «Новый приход» по фото накладной.
    kind text NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'receipt')),
    pinned boolean NOT NULL DEFAULT false,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_dialogs_user ON ai_dialogs (tenant_id, user_id, created_at DESC) WHERE archived_at IS NULL;

-- content — см. `Content` модуля: текст, вложения (id файлов), карточки, источники, варианты ответа. Расход и число
-- вопросов сотрудника за день считаются по этим строкам: готовый счётчик два компьютера затёрли бы друг другу
-- (ADR-0063).
CREATE TABLE ai_messages (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    dialog_id uuid NOT NULL REFERENCES ai_dialogs ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    state text NOT NULL DEFAULT 'done' CHECK (state IN ('pending', 'done', 'failed')),
    content jsonb NOT NULL DEFAULT '{}',
    tokens_in integer NOT NULL DEFAULT 0,
    tokens_out integer NOT NULL DEFAULT 0,
    -- 1 — ответ помог, -1 — нет, пусто — не оценён.
    rating smallint CHECK (rating IN (-1, 1)),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_messages_dialog ON ai_messages (dialog_id, created_at);
CREATE INDEX ai_messages_day ON ai_messages (tenant_id, created_at) WHERE role = 'user';

CREATE TABLE ai_drafts (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    message_id uuid NOT NULL REFERENCES ai_messages ON DELETE CASCADE,
    entity text NOT NULL CHECK (entity IN ('document', 'product', 'promotion', 'expense')),
    entity_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Статьи магазина. Статьи программы лежат в самой программе; строка с их code заменяет такую статью в этом магазине,
-- hidden_at — убирает её. Для разных языков статья своя.
CREATE TABLE kb_articles (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    code text,
    lang text NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru', 'kk')),
    section text NOT NULL,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    body_md text NOT NULL DEFAULT '',
    video_url text,
    published_at timestamptz,
    hidden_at timestamptz,
    updated_by uuid REFERENCES users ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kb_articles_tenant ON kb_articles (tenant_id, lang);

-- «Статья помогла?»: строка на сотрудника, итоги считаются.
CREATE TABLE kb_votes (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    article text NOT NULL,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    helpful boolean NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, article, user_id)
);

-- Обращение разработчику программы. Статус не хранится колонкой: его меняет поддержка на сервере учёта, а строку
-- обращения присылает компьютер. Статус — в последнем сообщении поддержки, где он указан.
CREATE TABLE tickets (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    number integer NOT NULL,
    kind text NOT NULL CHECK (kind IN ('question', 'bug', 'idea')),
    subject text NOT NULL CHECK (char_length(subject) <= 160),
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    app_version text NOT NULL DEFAULT '',
    device_info jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_tenant ON tickets (tenant_id, created_at DESC);

CREATE TABLE ticket_messages (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    ticket_id uuid NOT NULL REFERENCES tickets ON DELETE CASCADE,
    author text NOT NULL CHECK (author IN ('user', 'support')),
    user_id uuid REFERENCES users ON DELETE SET NULL,
    body text NOT NULL DEFAULT '',
    files uuid[] NOT NULL DEFAULT '{}',
    -- Поддержка сменила статус обращения.
    status text CHECK (status IN ('new', 'in_progress', 'planned', 'resolved')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_messages_ticket ON ticket_messages (ticket_id, created_at);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ai_dialogs', 'ai_messages', 'ai_drafts', 'kb_articles', 'kb_votes', 'tickets', 'ticket_messages'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
        PERFORM sync_track(t);
    END LOOP;
    -- Таблица модуля stock (миграция 130069): на новой базе модуль sync появляется позже него.
    PERFORM sync_track('import_doubts');
END;
$$;

-- Настройки ИИ на сервере учёта: какой службе, модели и по какому адресу отправлять каждую задачу (chat, receipt,
-- speech), инструкция ИИ, цены и пределы расхода. Меняются командой `ai-config`, позже — административным блоком
-- сайта; программа на компьютере о них не знает. Ключи служб — в файле переменных окружения сервера, здесь только
-- имя переменной.
CREATE TABLE ai_server_config (
    key text PRIMARY KEY,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Только сервер учёта: месячный расход магазина на ИИ и речь (миллиардные доли доллара) — по нему действует предел.
CREATE TABLE ai_spend (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    month date NOT NULL,
    cost_nano bigint NOT NULL DEFAULT 0,
    requests integer NOT NULL DEFAULT 0,
    tokens bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, month)
);
-- Какие сообщения обращений ушли поддержке и каким сообщением канала (для ответа на него).
CREATE TABLE ticket_deliveries (
    message_id uuid NOT NULL REFERENCES ticket_messages ON DELETE CASCADE,
    channel text NOT NULL,
    peer text NOT NULL,
    external_id text NOT NULL,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    ticket_id uuid NOT NULL REFERENCES tickets ON DELETE CASCADE,
    sent_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, channel, peer)
);
CREATE INDEX ticket_deliveries_external ON ticket_deliveries (channel, peer, external_id);
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ai_spend', 'ticket_deliveries'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END;
$$;

-- Чаты поддержки программы (не магазина) и одноразовые коды их привязки: выдаёт команда сервера `support-code`.
-- Роль сервера читает и меняет их только функциями ниже.
CREATE TABLE support_chats (
    channel text NOT NULL,
    peer text NOT NULL,
    linked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (channel, peer)
);
CREATE TABLE support_codes (
    code text PRIMARY KEY,
    expires_at timestamptz NOT NULL
);
REVOKE ALL ON support_chats, support_codes FROM retail_app;

CREATE FUNCTION support_code_new(p_code text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DELETE FROM support_codes WHERE expires_at < now();
    INSERT INTO support_codes (code, expires_at) VALUES (p_code, now() + interval '10 minutes');
$$;
CREATE FUNCTION support_bind(p_code text, p_channel text, p_peer text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    DELETE FROM support_codes WHERE expires_at < now();
    DELETE FROM support_codes WHERE code = p_code;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    INSERT INTO support_chats (channel, peer) VALUES (p_channel, p_peer) ON CONFLICT DO NOTHING;
    RETURN true;
END;
$$;

-- Сообщения сотрудников, ещё не отправленные в чаты поддержки канала.
CREATE FUNCTION support_pending(p_channel text, p_limit integer)
RETURNS TABLE (message_id uuid, tenant_id uuid, ticket_id uuid, peer text, number integer, kind text, subject text,
               body text, files integer, first boolean, store text, author text, app_version text, device_info jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT m.id, m.tenant_id, m.ticket_id, c.peer, t.number, t.kind, t.subject, m.body, cardinality(m.files),
           NOT EXISTS (SELECT 1 FROM ticket_messages e WHERE e.ticket_id = m.ticket_id AND e.created_at < m.created_at),
           tn.name, coalesce(u.first_name, ''), t.app_version, t.device_info
    FROM ticket_messages m
    JOIN tickets t ON t.id = m.ticket_id
    JOIN tenants tn ON tn.id = m.tenant_id
    LEFT JOIN users u ON u.id = m.user_id
    CROSS JOIN support_chats c
    WHERE m.author = 'user' AND c.channel = p_channel AND m.created_at > c.linked_at - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM ticket_deliveries d
                      WHERE d.message_id = m.id AND d.channel = c.channel AND d.peer = c.peer)
    ORDER BY m.created_at
    LIMIT p_limit;
$$;
CREATE FUNCTION support_sent(p_message uuid, p_channel text, p_peer text, p_external text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    INSERT INTO ticket_deliveries (message_id, channel, peer, external_id, tenant_id, ticket_id)
    SELECT m.id, p_channel, p_peer, p_external, m.tenant_id, m.ticket_id FROM ticket_messages m WHERE m.id = p_message
    ON CONFLICT DO NOTHING;
$$;
-- Ответ поддержки на сообщение канала или смена статуса. Номер обращения или NULL: чат не привязан или сообщение не
-- об обращении.
CREATE FUNCTION support_reply(p_id uuid, p_channel text, p_peer text, p_external text, p_body text, p_status text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    d ticket_deliveries%ROWTYPE;
    n integer;
BEGIN
    SELECT x.* INTO d FROM ticket_deliveries x
    JOIN support_chats c ON c.channel = x.channel AND c.peer = x.peer
    WHERE x.channel = p_channel AND x.peer = p_peer AND x.external_id = p_external
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    INSERT INTO ticket_messages (id, tenant_id, ticket_id, author, body, status)
    VALUES (p_id, d.tenant_id, d.ticket_id, 'support', p_body, p_status)
    ON CONFLICT (id) DO NOTHING;
    SELECT number INTO n FROM tickets WHERE id = d.ticket_id;
    RETURN n;
END;
$$;

-- Срок хранения диалогов магазина (`ai.dialog_retention_days`; 0 — бессрочно, по умолчанию 365). Закреплённые не
-- удаляются.
CREATE FUNCTION assistant_cleanup() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    WITH days AS (
        SELECT t.id AS tenant_id,
               coalesce((SELECT (s.value #>> '{}')::integer FROM settings s
                         WHERE s.tenant_id = t.id AND s.key = 'ai.dialog_retention_days'), 365) AS keep
        FROM tenants t
    ), d AS (
        DELETE FROM ai_dialogs a USING days
        WHERE a.tenant_id = days.tenant_id AND days.keep > 0 AND NOT a.pinned
          AND a.created_at < now() - make_interval(days => days.keep)
          AND NOT EXISTS (SELECT 1 FROM ai_messages m
                          WHERE m.dialog_id = a.id AND m.created_at >= now() - make_interval(days => days.keep))
        RETURNING 1
    )
    SELECT count(*)::integer FROM d;
$$;

GRANT EXECUTE ON FUNCTION support_code_new(text), support_bind(text, text, text), support_pending(text, integer),
    support_sent(uuid, text, text, text), support_reply(uuid, text, text, text, text, text), assistant_cleanup()
    TO retail_app;
REVOKE EXECUTE ON FUNCTION support_code_new(text), support_bind(text, text, text), support_pending(text, integer),
    support_sent(uuid, text, text, text), support_reply(uuid, text, text, text, text, text), assistant_cleanup()
    FROM PUBLIC;
