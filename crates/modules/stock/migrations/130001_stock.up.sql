-- Модуль stock (ТЗ 6.4, 6.5): складские документы, партии, движения, остатки, история цен.
-- Таблицы инвентаризации (inventory_*) — веха В4.

-- Сквозная нумерация документов по магазину и виду (ТЗ 7.7: «Приход № 13»).
CREATE TABLE doc_counters (
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id     uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    doc_type     text NOT NULL,
    last_number  integer NOT NULL,
    PRIMARY KEY (store_id, doc_type)
);

CREATE TABLE documents (
    id                 uuid PRIMARY KEY,
    tenant_id          uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id           uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    doc_type           text NOT NULL CHECK (doc_type IN ('receipt', 'writeoff', 'inventory', 'revalue')),
    number             integer NOT NULL CHECK (number > 0),
    doc_date           date NOT NULL,
    status             text NOT NULL CHECK (status IN ('draft', 'counting', 'posted')),
    supplier_id        uuid REFERENCES suppliers ON DELETE RESTRICT,
    supplier_doc_no    text CHECK (char_length(supplier_doc_no) <= 40),
    supplier_doc_date  date,
    reason_id          uuid REFERENCES reasons ON DELETE RESTRICT,
    inventory_kind     text CHECK (inventory_kind IN ('full', 'partial')),
    comment            text CHECK (char_length(comment) <= 1000),
    total_qty          integer NOT NULL DEFAULT 0,
    total_cost         bigint NOT NULL DEFAULT 0,
    total_sale         bigint NOT NULL DEFAULT 0,
    total_sale_new     bigint,
    labels_printed_at  timestamptz,
    source             text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'excel', 'photo_ai', 'inventory')),
    posted_at          timestamptz,
    posted_by          uuid REFERENCES users ON DELETE RESTRICT,
    unposted_at        timestamptz,
    unposted_by        uuid REFERENCES users ON DELETE RESTRICT,
    unpost_reason      text CHECK (char_length(unpost_reason) <= 500),
    parent_doc_id      uuid REFERENCES documents ON DELETE RESTRICT,
    currency           char(3) NOT NULL,
    fx_rate            numeric(18, 8) NOT NULL DEFAULT 1,
    created_at         timestamptz NOT NULL DEFAULT now(),
    created_by         uuid,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    updated_by         uuid,
    version            integer NOT NULL DEFAULT 1,
    UNIQUE (store_id, doc_type, number)
);
CREATE INDEX documents_list ON documents (tenant_id, doc_type, doc_date DESC, number DESC);

-- Партии закупа (ТЗ 6.5). seq — порядок FIFO при одинаковом received_at (порядок строк прихода).
CREATE TABLE batches (
    id                uuid PRIMARY KEY,
    tenant_id         uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id          uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    sku_id            uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    receipt_doc_id    uuid NOT NULL REFERENCES documents ON DELETE RESTRICT,
    receipt_line_id   uuid NOT NULL,
    received_at       timestamptz NOT NULL,
    seq               bigint GENERATED ALWAYS AS IDENTITY,
    qty_in            integer NOT NULL CHECK (qty_in > 0),
    qty_left          integer NOT NULL CHECK (qty_left BETWEEN 0 AND qty_in),
    unit_cost         bigint NOT NULL CHECK (unit_cost >= 0),
    unit_extra        bigint NOT NULL DEFAULT 0 CHECK (unit_extra >= 0),
    unit_cost_total   bigint GENERATED ALWAYS AS (unit_cost + unit_extra) STORED
);
CREATE INDEX batches_fifo ON batches (store_id, sku_id, received_at, seq);
CREATE INDEX batches_receipt ON batches (receipt_doc_id);

CREATE TABLE document_lines (
    id             uuid PRIMARY KEY,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    document_id    uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    line_no        smallint NOT NULL CHECK (line_no > 0),
    sku_id         uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty            integer NOT NULL,
    unit_cost      bigint CHECK (unit_cost >= 0),
    sale_price     bigint NOT NULL CHECK (sale_price >= 0),
    new_price      bigint CHECK (new_price >= 0),
    location_id    uuid REFERENCES locations ON DELETE RESTRICT,
    reason_id      uuid REFERENCES reasons ON DELETE RESTRICT,
    reason_text    text CHECK (char_length(reason_text) <= 200),
    photo_file_id  uuid,
    -- Партия удаляется при отмене проведения прихода; строка остаётся.
    batch_id       uuid REFERENCES batches ON DELETE SET NULL,
    cost_amount    bigint,
    comment        text CHECK (char_length(comment) <= 500),
    UNIQUE (document_id, line_no)
);
CREATE INDEX document_lines_sku ON document_lines (sku_id);

CREATE TABLE stock_moves (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id        uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    at              timestamptz NOT NULL,
    sku_id          uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    location_id     uuid REFERENCES locations ON DELETE RESTRICT,
    qty             integer NOT NULL CHECK (qty <> 0),
    batch_id        uuid REFERENCES batches ON DELETE SET NULL,
    cost_amount     bigint NOT NULL,
    source_type     text NOT NULL CHECK (source_type IN ('document', 'pos_sale', 'pos_return', 'order')),
    source_id       uuid NOT NULL,
    source_line_id  uuid NOT NULL,
    is_reversal     boolean NOT NULL DEFAULT false
);
CREATE INDEX stock_moves_sku ON stock_moves (store_id, sku_id, at);
CREATE INDEX stock_moves_source ON stock_moves (source_id, source_line_id);

CREATE TABLE stock_balances (
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id     uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    sku_id       uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty          integer NOT NULL,
    cost_amount  bigint NOT NULL,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (store_id, sku_id)
);

CREATE TABLE price_history (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    product_id   uuid NOT NULL REFERENCES products ON DELETE RESTRICT,
    at           timestamptz NOT NULL,
    old_price    bigint NOT NULL,
    new_price    bigint NOT NULL,
    source_type  text NOT NULL CHECK (source_type IN ('receipt_doc', 'revalue', 'product_edit')),
    source_id    uuid,
    user_id      uuid NOT NULL REFERENCES users ON DELETE RESTRICT
);
CREATE INDEX price_history_product ON price_history (product_id, at DESC);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['doc_counters', 'documents', 'batches', 'document_lines', 'stock_moves', 'stock_balances',
                             'price_history']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;
