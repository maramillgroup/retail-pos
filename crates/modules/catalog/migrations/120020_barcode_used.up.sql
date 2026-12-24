-- Внутренние штрихкоды, выданные до восстановления из резервной копии (ADR-0068): в копии их может не быть, но
-- этикетки уже наклеены — второй раз такой код не выдаётся.
CREATE TABLE barcode_used (
    tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    code       text NOT NULL,
    PRIMARY KEY (tenant_id, code)
);
ALTER TABLE barcode_used ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON barcode_used USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
