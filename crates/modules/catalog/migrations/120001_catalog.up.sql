-- Модуль catalog (ТЗ 3.7, 6.3; ADR-0007): единицы, категории, типы, размерные шкалы, товары, фото,
-- варианты (SKU), штрихкоды, места хранения, поставщики, причины, статьи расходов.

-- Единицы — общий справочник, расширяет разработчик; не данные магазина.
CREATE TABLE units (
    code          text PRIMARY KEY,
    name_short    text NOT NULL,
    plural_forms  text[] NOT NULL CHECK (cardinality(plural_forms) = 3),
    okei_code     char(3) NOT NULL
);
INSERT INTO units (code, name_short, plural_forms, okei_code) VALUES
    ('pcs', 'шт', ARRAY['штука', 'штуки', 'штук'], '796'),
    ('pair', 'пара', ARRAY['пара', 'пары', 'пар'], '715'),
    ('set', 'компл.', ARRAY['комплект', 'комплекта', 'комплектов'], '839');
REVOKE INSERT, UPDATE, DELETE ON units FROM retail_app;

CREATE TABLE expense_categories (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    pnl_group   text NOT NULL CHECK (pnl_group IN ('opex', 'payroll', 'tax', 'delivery', 'writeoff')),
    -- Системная статья («Списания») не удаляется и не переименовывается.
    is_system   boolean NOT NULL DEFAULT false,
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, name)
);

CREATE TABLE size_scales (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    kind        text NOT NULL CHECK (kind IN ('numeric', 'letter')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, name)
);

CREATE TABLE size_values (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    scale_id    uuid NOT NULL REFERENCES size_scales ON DELETE RESTRICT,
    label       text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 10),
    sort_order  smallint NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (scale_id, label)
);

CREATE TABLE categories (
    id                uuid PRIMARY KEY,
    tenant_id         uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    unit_code         text NOT NULL REFERENCES units ON DELETE RESTRICT,
    size_scale_id     uuid REFERENCES size_scales ON DELETE RESTRICT,
    marking_required  boolean NOT NULL DEFAULT false,
    sort_order        smallint NOT NULL,
    archived_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    created_by        uuid,
    updated_at        timestamptz NOT NULL DEFAULT now(),
    updated_by        uuid,
    version           integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, name)
);

CREATE TABLE product_types (
    id           uuid PRIMARY KEY,
    tenant_id    uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    category_id  uuid NOT NULL REFERENCES categories ON DELETE RESTRICT,
    name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    unit_code    text REFERENCES units ON DELETE RESTRICT,
    archived_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   uuid,
    version      integer NOT NULL DEFAULT 1,
    UNIQUE (category_id, name)
);

CREATE TABLE suppliers (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
    tax_id              text CHECK (char_length(tax_id) <= 20),
    tax_id_type         text,
    country_data        jsonb,
    contact_name        text,
    phone               text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
    whatsapp            text CHECK (whatsapp ~ '^\+[1-9][0-9]{6,14}$'),
    city                text,
    address             text,
    payment_delay_days  smallint CHECK (payment_delay_days >= 0),
    delivery_terms      text CHECK (char_length(delivery_terms) <= 500),
    archived_at         timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    created_by          uuid,
    updated_at          timestamptz NOT NULL DEFAULT now(),
    updated_by          uuid,
    version             integer NOT NULL DEFAULT 1
);
CREATE INDEX suppliers_tenant ON suppliers (tenant_id);

CREATE TABLE location_zones (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id    uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    letter      char(1) NOT NULL CHECK (letter ~ '^[A-Z]$'),
    name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     integer NOT NULL DEFAULT 1,
    UNIQUE (store_id, letter)
);

CREATE TABLE locations (
    id               uuid PRIMARY KEY,
    tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id         uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    zone_id          uuid NOT NULL REFERENCES location_zones ON DELETE RESTRICT,
    rack             smallint NOT NULL CHECK (rack BETWEEN 1 AND 999),
    shelf            smallint CHECK (shelf BETWEEN 1 AND 99),
    code             text NOT NULL,
    label_code       text NOT NULL,
    last_counted_at  timestamptz,
    disabled_at      timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    created_by       uuid,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    updated_by       uuid,
    version          integer NOT NULL DEFAULT 1,
    UNIQUE (store_id, code),
    UNIQUE (tenant_id, label_code),
    CHECK (label_code = 'L' || code)
);

CREATE TABLE products (
    id                uuid PRIMARY KEY,
    tenant_id         uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    article           text NOT NULL CHECK (char_length(article) BETWEEN 1 AND 40),
    category_id       uuid NOT NULL REFERENCES categories ON DELETE RESTRICT,
    type_id           uuid NOT NULL REFERENCES product_types ON DELETE RESTRICT,
    gender            text NOT NULL CHECK (gender IN ('female', 'male', 'unisex', 'kids')),
    season            text NOT NULL CHECK (season IN ('winter', 'demi', 'summer', 'all')),
    color             text CHECK (char_length(color) <= 60),
    material          text CHECK (char_length(material) <= 60),
    brand             text CHECK (char_length(brand) <= 60),
    country           text CHECK (char_length(country) <= 60),
    attributes        jsonb NOT NULL DEFAULT '[]',
    description       text CHECK (char_length(description) <= 4000),
    unit_code         text NOT NULL REFERENCES units ON DELETE RESTRICT,
    sale_price        bigint NOT NULL CHECK (sale_price >= 0),
    location_id       uuid REFERENCES locations ON DELETE RESTRICT,
    supplier_id       uuid REFERENCES suppliers ON DELETE RESTRICT,
    show_online       boolean NOT NULL DEFAULT false,
    marking_required  boolean NOT NULL DEFAULT false,
    archived_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    created_by        uuid,
    updated_at        timestamptz NOT NULL DEFAULT now(),
    updated_by        uuid,
    version           integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, article)
);
-- Поиск по подстроке названия и артикула (ТЗ 6.12).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX products_search ON products USING gin ((name || ' ' || article) gin_trgm_ops);

CREATE TABLE product_photos (
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    product_id  uuid NOT NULL REFERENCES products ON DELETE CASCADE,
    position    smallint NOT NULL CHECK (position BETWEEN 1 AND 4),
    file_id     uuid NOT NULL REFERENCES files ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    PRIMARY KEY (product_id, position)
);

CREATE TABLE skus (
    id             uuid PRIMARY KEY,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    product_id     uuid NOT NULL REFERENCES products ON DELETE RESTRICT,
    size_value_id  uuid REFERENCES size_values ON DELETE RESTRICT,
    ntin           text CHECK (ntin ~ '^[0-9]{13,14}$'),
    gtin           text CHECK (gtin ~ '^([0-9]{8}|[0-9]{13}|[0-9]{14})$'),
    archived_at    timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    created_by     uuid,
    updated_at     timestamptz NOT NULL DEFAULT now(),
    updated_by     uuid,
    version        integer NOT NULL DEFAULT 1,
    UNIQUE (product_id, size_value_id)
);
-- Товар без размера — один SKU.
CREATE UNIQUE INDEX skus_one_without_size ON skus (product_id) WHERE size_value_id IS NULL;

CREATE TABLE barcodes (
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    code        text NOT NULL CHECK (char_length(code) BETWEEN 4 AND 48),
    sku_id      uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    kind        text NOT NULL CHECK (kind IN ('internal', 'factory')),
    is_primary  boolean NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    PRIMARY KEY (tenant_id, code)
);
CREATE UNIQUE INDEX barcodes_one_primary ON barcodes (sku_id) WHERE is_primary;
CREATE INDEX barcodes_sku ON barcodes (sku_id);

CREATE TABLE reasons (
    id                   uuid PRIMARY KEY,
    tenant_id            uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    operation            text NOT NULL CHECK (operation IN ('writeoff', 'return', 'revalue', 'cash_diff', 'cash_in', 'cash_out', 'unpost')),
    name                 text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    is_system            boolean NOT NULL,
    expense_category_id  uuid REFERENCES expense_categories ON DELETE RESTRICT,
    use_count            integer NOT NULL DEFAULT 0,
    created_at           timestamptz NOT NULL DEFAULT now(),
    created_by           uuid,
    updated_at           timestamptz NOT NULL DEFAULT now(),
    updated_by           uuid,
    version              integer NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, operation, name)
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['expense_categories', 'size_scales', 'size_values', 'categories', 'product_types', 'suppliers',
                             'location_zones', 'locations', 'products', 'product_photos', 'skus', 'barcodes', 'reasons']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;

-- Справочники магазина по умолчанию (ТЗ 6.3, 7.6). Повторный вызов ничего не дублирует.
-- Вызывается в транзакции магазина (RLS) при создании тенанта; миграция вызывает её для уже существующих.
CREATE FUNCTION catalog_setup_defaults(p_tenant uuid) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    s_shoes uuid; s_letter uuid; s_clothes uuid; s_socks uuid; s_hats uuid;
    e_salary uuid; e_household uuid; e_delivery uuid;
    v numeric;
    i integer;
BEGIN
    INSERT INTO expense_categories (id, tenant_id, name, pnl_group, is_system) VALUES
        (gen_random_uuid(), p_tenant, 'Аренда', 'opex', false),
        (gen_random_uuid(), p_tenant, 'Зарплата', 'payroll', false),
        (gen_random_uuid(), p_tenant, 'Коммунальные и интернет', 'opex', false),
        (gen_random_uuid(), p_tenant, 'Реклама', 'opex', false),
        (gen_random_uuid(), p_tenant, 'Налоги', 'tax', false),
        (gen_random_uuid(), p_tenant, 'Доставка', 'delivery', false),
        (gen_random_uuid(), p_tenant, 'Хозяйственные нужды', 'opex', false),
        (gen_random_uuid(), p_tenant, 'Прочее', 'opex', false),
        (gen_random_uuid(), p_tenant, 'Списания', 'writeoff', true)
    ON CONFLICT (tenant_id, name) DO NOTHING;
    SELECT id INTO e_salary FROM expense_categories WHERE tenant_id = p_tenant AND name = 'Зарплата';
    SELECT id INTO e_household FROM expense_categories WHERE tenant_id = p_tenant AND name = 'Хозяйственные нужды';
    SELECT id INTO e_delivery FROM expense_categories WHERE tenant_id = p_tenant AND name = 'Доставка';

    INSERT INTO size_scales (id, tenant_id, name, kind) VALUES
        (gen_random_uuid(), p_tenant, 'Обувь RU', 'numeric'),
        (gen_random_uuid(), p_tenant, 'Одежда буквенная', 'letter'),
        (gen_random_uuid(), p_tenant, 'Одежда RU', 'numeric'),
        (gen_random_uuid(), p_tenant, 'Носки', 'numeric'),
        (gen_random_uuid(), p_tenant, 'Головные уборы', 'numeric')
    ON CONFLICT (tenant_id, name) DO NOTHING;
    SELECT id INTO s_shoes FROM size_scales WHERE tenant_id = p_tenant AND name = 'Обувь RU';
    SELECT id INTO s_letter FROM size_scales WHERE tenant_id = p_tenant AND name = 'Одежда буквенная';
    SELECT id INTO s_clothes FROM size_scales WHERE tenant_id = p_tenant AND name = 'Одежда RU';
    SELECT id INTO s_socks FROM size_scales WHERE tenant_id = p_tenant AND name = 'Носки';
    SELECT id INTO s_hats FROM size_scales WHERE tenant_id = p_tenant AND name = 'Головные уборы';

    -- Обувь RU: 16–50 с шагом 0,5 (полуразмеры включаются галочкой в форме товара).
    i := 0;
    v := 16;
    WHILE v <= 50 LOOP
        INSERT INTO size_values (id, tenant_id, scale_id, label, sort_order)
        VALUES (gen_random_uuid(), p_tenant, s_shoes,
                CASE WHEN v = trunc(v) THEN trunc(v)::integer::text ELSE replace(v::text, '.', ',') END, i)
        ON CONFLICT (scale_id, label) DO NOTHING;
        i := i + 1;
        v := v + 0.5;
    END LOOP;
    INSERT INTO size_values (id, tenant_id, scale_id, label, sort_order)
    SELECT gen_random_uuid(), p_tenant, s_letter, l, o - 1
    FROM unnest(ARRAY['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL']) WITH ORDINALITY AS x(l, o)
    ON CONFLICT (scale_id, label) DO NOTHING;
    INSERT INTO size_values (id, tenant_id, scale_id, label, sort_order)
    SELECT gen_random_uuid(), p_tenant, s_clothes, n::text, (n - 38) / 2 FROM generate_series(38, 60, 2) AS n
    ON CONFLICT (scale_id, label) DO NOTHING;
    INSERT INTO size_values (id, tenant_id, scale_id, label, sort_order)
    SELECT gen_random_uuid(), p_tenant, s_socks, n::text, n - 21 FROM generate_series(21, 31) AS n
    ON CONFLICT (scale_id, label) DO NOTHING;
    INSERT INTO size_values (id, tenant_id, scale_id, label, sort_order)
    SELECT gen_random_uuid(), p_tenant, s_hats, n::text, n - 52 FROM generate_series(52, 62) AS n
    ON CONFLICT (scale_id, label) DO NOTHING;

    INSERT INTO categories (id, tenant_id, name, unit_code, size_scale_id, sort_order) VALUES
        (gen_random_uuid(), p_tenant, 'Обувь', 'pair', s_shoes, 1),
        (gen_random_uuid(), p_tenant, 'Одежда', 'pcs', s_letter, 2),
        (gen_random_uuid(), p_tenant, 'Носки и колготки', 'pair', s_socks, 3),
        (gen_random_uuid(), p_tenant, 'Сумки', 'pcs', NULL, 4),
        (gen_random_uuid(), p_tenant, 'Головные уборы', 'pcs', s_hats, 5),
        (gen_random_uuid(), p_tenant, 'Аксессуары', 'pcs', NULL, 6)
    ON CONFLICT (tenant_id, name) DO NOTHING;

    -- Причины (ТЗ 7.6); «Другое» — свободный текст, сохраняется как своя причина.
    INSERT INTO reasons (id, tenant_id, operation, name, is_system, expense_category_id)
    SELECT gen_random_uuid(), p_tenant, op, nm, true, ec
    FROM (VALUES
        ('writeoff', 'брак', NULL::uuid), ('writeoff', 'порча', NULL), ('writeoff', 'утеря или кража', NULL),
        ('writeoff', 'недостача по инвентаризации', NULL), ('writeoff', 'подарок или для себя', NULL),
        ('return', 'не подошёл размер', NULL), ('return', 'брак', NULL), ('return', 'не понравился', NULL),
        ('revalue', 'конец сезона', NULL), ('revalue', 'залежался', NULL), ('revalue', 'мелкий дефект', NULL),
        ('revalue', 'новая закупочная цена', NULL), ('revalue', 'ошибка в цене', NULL),
        ('cash_diff', 'ошибка сдачи', NULL), ('cash_diff', 'не пробили чек', NULL),
        ('cash_in', 'размен', NULL),
        ('cash_out', 'инкассация (передано владельцу)', NULL), ('cash_out', 'аванс или зарплата', e_salary),
        ('cash_out', 'оплата поставщику', NULL), ('cash_out', 'хозяйственные нужды', e_household),
        ('cash_out', 'доставка товара', e_delivery),
        ('unpost', 'ошибка в количестве', NULL), ('unpost', 'ошибка в цене', NULL), ('unpost', 'не тот товар', NULL),
        ('unpost', 'дубль документа', NULL)
    ) AS r(op, nm, ec)
    ON CONFLICT (tenant_id, operation, name) DO NOTHING;
END $$;
GRANT EXECUTE ON FUNCTION catalog_setup_defaults(uuid) TO retail_app;

SELECT catalog_setup_defaults(id) FROM tenants;
