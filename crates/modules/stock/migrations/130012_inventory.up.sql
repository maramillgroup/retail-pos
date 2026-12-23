-- Инвентаризация (ТЗ §6.4, §7.1, §9.4; ADR-0052). Документ — строка `documents` с видом `inventory`:
-- Черновик → Идёт счёт → Сверка → Проведена.

ALTER TABLE documents DROP CONSTRAINT documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
    CHECK (status IN ('draft', 'counting', 'review', 'posted'));

-- Полная инвентаризация останавливает кассу, поэтому в магазине идёт не больше одной.
CREATE UNIQUE INDEX documents_one_full_inventory ON documents (store_id)
    WHERE doc_type = 'inventory' AND inventory_kind = 'full' AND status IN ('counting', 'review');

-- Кто сейчас считает на этом компьютере: бейдж или PIN-код проверяет сервер, он же подписывает им места.
CREATE TABLE inventory_counters (
    document_id   uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    device_id     uuid NOT NULL,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id       uuid NOT NULL,
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin', 'none')),
    at            timestamptz NOT NULL,
    PRIMARY KEY (document_id, device_id)
);

-- Счёт места: попытка. Остаток для сравнения берётся на `finished_at` («Место готово»).
-- `voided` — место отправлено на пересчёт из сверки.
CREATE TABLE inventory_counts (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    document_id   uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    location_id   uuid NOT NULL REFERENCES locations ON DELETE RESTRICT,
    counted_by    uuid NOT NULL,
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin', 'none')),
    started_at    timestamptz NOT NULL,
    finished_at   timestamptz,
    attempt       smallint NOT NULL CHECK (attempt > 0),
    voided        boolean NOT NULL DEFAULT false,
    UNIQUE (document_id, location_id, attempt)
);
-- Одно место одновременно считает только один сотрудник, в любой инвентаризации.
CREATE UNIQUE INDEX inventory_counts_open_place ON inventory_counts (location_id) WHERE finished_at IS NULL;

CREATE TABLE inventory_scans (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    count_id    uuid NOT NULL REFERENCES inventory_counts ON DELETE CASCADE,
    sku_id      uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty         integer NOT NULL CHECK (qty > 0),
    manual      boolean NOT NULL DEFAULT false,
    scanned_at  timestamptz NOT NULL
);
CREATE INDEX inventory_scans_count ON inventory_scans (count_id);

-- Снятые при сверке зачёты пересортицы.
CREATE TABLE inventory_regrade_off (
    document_id  uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    sku_from     uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    sku_to       uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    PRIMARY KEY (document_id, sku_from, sku_to)
);

-- Итог проведённой инвентаризации. Один размер может быть частью пересортицы и частью недостачи.
CREATE TABLE inventory_results (
    id             uuid PRIMARY KEY,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    document_id    uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    sku_id         uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    pair_sku_id    uuid REFERENCES skus ON DELETE RESTRICT,
    kind           text NOT NULL CHECK (kind IN ('shortage', 'surplus', 'regrade', 'moved')),
    qty_book       integer NOT NULL,
    qty_fact       integer NOT NULL,
    qty_diff       integer NOT NULL,
    cost_diff      bigint NOT NULL DEFAULT 0,
    location_book  uuid REFERENCES locations ON DELETE RESTRICT,
    location_fact  uuid REFERENCES locations ON DELETE RESTRICT
);
CREATE INDEX inventory_results_document ON inventory_results (document_id);

-- «На проверке»: расхождения частичной инвентаризации ждут решения. Остатки до него не меняются.
CREATE TABLE inventory_reviews (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id      uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    document_id   uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
    sku_id        uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    pair_sku_id   uuid REFERENCES skus ON DELETE RESTRICT,
    location_id   uuid REFERENCES locations ON DELETE RESTRICT,
    kind          text NOT NULL CHECK (kind IN ('shortage', 'surplus', 'regrade')),
    qty_book      integer NOT NULL,
    qty_fact      integer NOT NULL,
    qty_diff      integer NOT NULL CHECK (qty_diff <> 0),
    cost_diff     bigint NOT NULL DEFAULT 0,
    counted_by    uuid,
    created_at    timestamptz NOT NULL,
    due_at        timestamptz NOT NULL,
    closed_at     timestamptz,
    closed_how    text CHECK (closed_how IN ('found', 'recount', 'confirmed', 'full')),
    closed_by     uuid,
    close_doc_id  uuid REFERENCES documents ON DELETE RESTRICT,
    CHECK ((closed_at IS NULL) = (closed_how IS NULL)),
    CHECK ((kind = 'regrade') = (pair_sku_id IS NOT NULL))
);
CREATE INDEX inventory_reviews_open ON inventory_reviews (store_id) WHERE closed_at IS NULL;
CREATE INDEX inventory_reviews_document ON inventory_reviews (document_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['inventory_counters', 'inventory_counts', 'inventory_scans', 'inventory_regrade_off',
                             'inventory_results', 'inventory_reviews'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;
