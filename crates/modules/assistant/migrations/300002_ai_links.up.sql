-- Свой ИИ владельца (ADR-0130): Claude, ChatGPT и другие службы, которым владелец открыл магазин. Только сервер учёта.
CREATE TABLE ai_links (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    store_id      uuid NOT NULL REFERENCES stores ON DELETE CASCADE,
    user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    -- Название службы, как его видел владелец, когда разрешал.
    service       text NOT NULL,
    -- Номер действующего ключа обновления; 0 — владелец разрешил, а служба доступ ещё не забрала.
    generation    integer NOT NULL DEFAULT 0,
    rotated_at    timestamptz NOT NULL DEFAULT now(),
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz,
    revoked_at    timestamptz
);
CREATE INDEX ai_links_tenant ON ai_links (tenant_id, created_at);

-- Черновики, которые начал подключённый ИИ: дополнять он может только их.
CREATE TABLE ai_link_drafts (
    link_id      uuid NOT NULL REFERENCES ai_links ON DELETE CASCADE,
    document_id  uuid NOT NULL,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    PRIMARY KEY (link_id, document_id)
);

ALTER TABLE ai_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_links USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
ALTER TABLE ai_link_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_link_drafts USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
