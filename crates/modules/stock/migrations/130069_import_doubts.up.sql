-- Приход по фото накладной (ТЗ §9.8, ADR-0069): строки, в которых распознавание не уверено, подсвечены, пока
-- сотрудник их не поправит или не отметит проверенными. Отдельная таблица: строки черновика при каждом сохранении
-- записываются заново.
CREATE TABLE import_doubts (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    document_id uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    sku_id uuid NOT NULL REFERENCES skus ON DELETE CASCADE,
    note text NOT NULL,
    PRIMARY KEY (document_id, sku_id)
);
ALTER TABLE import_doubts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_doubts USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
