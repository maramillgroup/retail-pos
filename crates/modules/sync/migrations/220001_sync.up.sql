-- Модуль sync (ТЗ §3.3, §6.13; ADR-0044 п. 1): работа ПК без связи.
-- На ПК (подключение с retail.node = 'local') каждое изменение строки таблиц магазина пишется триггером в sync_log
-- в той же транзакции; журнал уходит на сервер пакетами. На сервере триггеры молчат (retail.node не задан).

-- ПК: журнал изменений к отправке. xid — номер транзакции: отправляются только строки завершённых транзакций.
CREATE TABLE sync_log (
    seq bigserial PRIMARY KEY,
    xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
    tbl text NOT NULL,
    op text NOT NULL CHECK (op IN ('upsert', 'delete')),
    pk jsonb NOT NULL,
    row jsonb,
    at timestamptz NOT NULL DEFAULT now()
);

-- ПК: с каким сервером связана база и как идёт отправка (одна строка).
CREATE TABLE sync_state (
    id smallint PRIMARY KEY CHECK (id = 1),
    upstream text NOT NULL,
    device_token text NOT NULL,
    device_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    linked_at timestamptz NOT NULL DEFAULT now(),
    last_ok_at timestamptz,
    last_try_at timestamptz,
    offline_since timestamptz,
    last_error text
);
ALTER TABLE sync_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sync_state USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Сервер: журнал приёма пакетов (ТЗ §6.13 sync_batches); id — client_uuid пакета.
CREATE TABLE sync_batches (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    device_id uuid NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    ops_count integer NOT NULL,
    status text NOT NULL CHECK (status IN ('ok', 'partial', 'error')),
    errors jsonb
);
CREATE INDEX sync_batches_device ON sync_batches (tenant_id, device_id, received_at);
ALTER TABLE sync_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sync_batches USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Запись изменения строки. Аргументы триггера — колонки первичного ключа таблицы.
CREATE FUNCTION sync_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    r jsonb;
    o jsonb;
    k jsonb := '{}';
    ko jsonb := '{}';
    c text;
BEGIN
    IF current_setting('retail.node', true) IS DISTINCT FROM 'local' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
        o := to_jsonb(OLD);
        FOREACH c IN ARRAY TG_ARGV LOOP ko := ko || jsonb_build_object(c, o -> c); END LOOP;
        INSERT INTO sync_log (tbl, op, pk, row) VALUES (TG_TABLE_NAME, 'delete', ko, NULL);
        RETURN NULL;
    END IF;
    r := to_jsonb(NEW);
    FOREACH c IN ARRAY TG_ARGV LOOP k := k || jsonb_build_object(c, r -> c); END LOOP;
    IF TG_OP = 'UPDATE' THEN
        o := to_jsonb(OLD);
        FOREACH c IN ARRAY TG_ARGV LOOP ko := ko || jsonb_build_object(c, o -> c); END LOOP;
        -- Ключ строки изменился — на сервере прежняя строка удаляется.
        IF ko <> k THEN
            INSERT INTO sync_log (tbl, op, pk, row) VALUES (TG_TABLE_NAME, 'delete', ko, NULL);
        END IF;
    END IF;
    INSERT INTO sync_log (tbl, op, pk, row) VALUES (TG_TABLE_NAME, 'upsert', k, r);
    RETURN NULL;
END;
$$;

-- Триггер записи на таблицы магазина. Не копируются: служебные (outbox, журнал поддержки), устройства и подписка
-- (их ведёт сервер), сами таблицы sync. Новая таблица магазина — в своей миграции вызвать sync_track('<таблица>').
CREATE FUNCTION sync_track(t text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    cols text;
BEGIN
    SELECT string_agg(quote_literal(a.attname), ', ' ORDER BY array_position(i.indkey, a.attnum))
      INTO cols
      FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
     WHERE i.indrelid = t::regclass AND i.indisprimary;
    IF cols IS NULL THEN
        RAISE EXCEPTION 'у таблицы % нет первичного ключа', t;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS sync_capture ON %I', t);
    EXECUTE format('CREATE TRIGGER sync_capture AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture(%s)', t, cols);
END;
$$;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'tenants', 'stores', 'settings', 'audit_log', 'user_prefs', 'files',
        'users', 'roles', 'role_permissions', 'badges',
        'categories', 'product_types', 'size_scales', 'size_values', 'products', 'product_photos', 'skus', 'barcodes',
        'suppliers', 'reasons', 'expense_categories', 'location_zones', 'locations', 'price_history', 'storefront_settings',
        'documents', 'document_lines', 'doc_counters', 'batches', 'stock_moves', 'stock_balances', 'import_card_fills',
        'carts', 'shifts', 'shift_staff', 'pos_checks', 'pos_check_lines', 'pos_check_payments', 'pos_counters',
        'cash_operations'
    ] LOOP
        PERFORM sync_track(t);
    END LOOP;
END;
$$;
