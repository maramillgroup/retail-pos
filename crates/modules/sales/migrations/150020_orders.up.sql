-- Заказы онлайн (ТЗ §6.6, §7.2, §9.3; ADR-0072): заказ по телефону или из соцсетей держит товар до выдачи или отмены.
CREATE TABLE orders (
    id                uuid PRIMARY KEY,
    tenant_id         uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    store_id          uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    number            integer NOT NULL,
    channel           text NOT NULL CHECK (channel IN ('phone', 'whatsapp', 'instagram', 'kaspi', 'other', 'site')),
    customer_id       uuid REFERENCES customers ON DELETE RESTRICT,
    contact_name      text CHECK (char_length(contact_name) BETWEEN 1 AND 60),
    contact_phone     text CHECK (contact_phone ~ '^\+[1-9][0-9]{6,14}$'),
    delivery_kind     text NOT NULL CHECK (delivery_kind IN ('pickup', 'courier', 'post')),
    delivery_address  text CHECK (char_length(delivery_address) BETWEEN 1 AND 300),
    comment           text CHECK (char_length(comment) BETWEEN 1 AND 300),
    status            text NOT NULL CHECK (status IN ('new', 'assembling', 'assembled', 'issued', 'cancelled')),
    paid_at           timestamptz,
    total             bigint NOT NULL CHECK (total >= 0),
    check_id          uuid,
    issued_at         timestamptz,
    cancelled_at      timestamptz,
    cancel_reason     text CHECK (char_length(cancel_reason) BETWEEN 1 AND 200),
    anonymized_at     timestamptz,
    created_at        timestamptz NOT NULL,
    created_by        uuid,
    updated_at        timestamptz NOT NULL DEFAULT now(),
    updated_by        uuid,
    version           integer NOT NULL DEFAULT 1,
    CONSTRAINT orders_erased CHECK (
        CASE WHEN anonymized_at IS NULL THEN contact_name IS NOT NULL AND contact_phone IS NOT NULL
             ELSE contact_name IS NULL AND contact_phone IS NULL AND delivery_address IS NULL AND comment IS NULL END)
);
-- Номера не уникальны нарочно: два компьютера без связи не должны мешать друг другу (ADR-0063).
CREATE INDEX orders_store_at ON orders (store_id, created_at DESC);
CREATE INDEX orders_active ON orders (store_id) WHERE status IN ('new', 'assembling', 'assembled');
CREATE INDEX orders_customer ON orders (customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE order_lines (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    order_id      uuid NOT NULL REFERENCES orders ON DELETE CASCADE,
    line_no       smallint NOT NULL,
    sku_id        uuid NOT NULL REFERENCES skus ON DELETE RESTRICT,
    qty           integer NOT NULL CHECK (qty > 0),
    -- Цена и скидка на всю строку — на день заказа: столько покупателю и назвали.
    price         bigint NOT NULL CHECK (price >= 0),
    discount      bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
    promotion_id  uuid,
    promo_name    text,
    picked        integer NOT NULL DEFAULT 0 CHECK (picked BETWEEN 0 AND qty)
);
CREATE INDEX order_lines_order ON order_lines (order_id, line_no);
CREATE INDEX order_lines_sku ON order_lines (sku_id);

CREATE TABLE order_counters (
    store_id   uuid NOT NULL REFERENCES stores ON DELETE RESTRICT,
    node       integer NOT NULL DEFAULT 0,
    tenant_id  uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    last       integer NOT NULL,
    PRIMARY KEY (store_id, node)
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['orders', 'order_lines', 'order_counters'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;

-- Правка с другого компьютера, пришедшая обменом позже, не возвращает стёртые данные и не открывает завершённый заказ.
-- Выдача сильнее отмены: по чеку товар уже отдан.
CREATE FUNCTION orders_keep_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.anonymized_at IS NOT NULL
       OR (OLD.status = 'issued' AND NEW.status <> 'issued')
       OR (OLD.status = 'cancelled' AND NEW.status NOT IN ('cancelled', 'issued')) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER orders_keep_final BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION orders_keep_final();

-- Резерв (ТЗ §7.2: доступно = остаток − резерв). Не хранится числом, а считается по заказам: проведён чек выдачи —
-- резерва уже нет, даже если статус заказа ещё не обновился.
CREATE VIEW stock_reserves WITH (security_invoker = true) AS
SELECT o.tenant_id, o.store_id, o.id AS order_id, o.created_at, l.sku_id, sum(l.qty)::integer AS qty
FROM orders o JOIN order_lines l ON l.order_id = o.id
WHERE o.status IN ('new', 'assembling', 'assembled')
  AND NOT EXISTS (SELECT 1 FROM pos_checks c WHERE c.order_id = o.id AND c.kind = 'sale' AND c.status <> 'held')
GROUP BY o.tenant_id, o.store_id, o.id, o.created_at, l.sku_id;

-- Каким заказам не хватает товара: сначала товар получает более ранний заказ.
CREATE VIEW order_shortages WITH (security_invoker = true) AS
SELECT r.tenant_id, r.store_id, r.order_id, r.sku_id, r.need, greatest(r.have, 0)::integer AS have
FROM (SELECT s.tenant_id, s.store_id, s.order_id, s.sku_id, s.qty AS need,
             coalesce(b.qty, 0) - (sum(s.qty) OVER (PARTITION BY s.store_id, s.sku_id ORDER BY s.created_at, s.order_id) - s.qty) AS have
      FROM stock_reserves s LEFT JOIN stock_balances b ON b.store_id = s.store_id AND b.sku_id = s.sku_id) r
WHERE r.have < r.need;

-- Завершённые заказы, чьи личные данные пора стереть: срок тот же, что у покупателей. Идёт мимо RLS, отдаёт только номера.
CREATE FUNCTION sales_expired_orders() RETURNS TABLE (tenant_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT o.tenant_id, o.id
    FROM orders o JOIN settings s ON s.tenant_id = o.tenant_id AND s.key = 'customers'
    WHERE o.anonymized_at IS NULL AND o.status IN ('issued', 'cancelled')
      AND coalesce(o.issued_at, o.cancelled_at, o.created_at)
          < now() - make_interval(months => (s.value ->> 'retention_months')::int)
$$;
GRANT EXECUTE ON FUNCTION sales_expired_orders() TO retail_app;
