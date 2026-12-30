-- Таблица товаров, которую свой ИИ владельца загружает в приёмку целиком (ADR-0144): файл по одноразовой ссылке или
-- текст с фото. Только сервер учёта; строки удаляются, когда черновик создан, остальное — через сутки.
CREATE TABLE ai_link_tables (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    link_id      uuid NOT NULL REFERENCES ai_links ON DELETE CASCADE,
    -- Прочитанный файл; пусто — его ещё не загрузили.
    file         json,
    -- Прочитано с фото самим ИИ, а не из файла.
    from_photo   boolean NOT NULL DEFAULT false,
    -- Столбцы, исправления и пропуски, о которых уже договорились: повторять их в каждом запросе не нужно.
    state        json NOT NULL DEFAULT '{}',
    created_at   timestamptz NOT NULL DEFAULT now(),
    -- Черновик создаётся: второй такой же запрос его не повторит.
    taken_at     timestamptz,
    document_id  uuid
);
CREATE INDEX ai_link_tables_link ON ai_link_tables (link_id, created_at);
ALTER TABLE ai_link_tables ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_link_tables USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
