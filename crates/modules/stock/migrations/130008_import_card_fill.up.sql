-- Приход из Excel: что дописать в карточку товара, найденного по артикулу (ADR-0028 п. 12). Заполненные ячейки
-- файла копятся в черновике и пишутся в карточку при проведении прихода; удалили черновик — удаляются и они.
CREATE TABLE import_card_fills (
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    document_id  uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    product_id   uuid NOT NULL REFERENCES products ON DELETE CASCADE,
    fields       jsonb NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, product_id)
);
ALTER TABLE import_card_fills ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_card_fills USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
