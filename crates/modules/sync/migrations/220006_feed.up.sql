-- Сервер: журнал изменений для других компьютеров магазина (ADR-0063). Хранит только ключ строки — саму строку сервер
-- читает при выдаче, поэтому прежние значения (телефоны, имена) в журнале не остаются. Одна запись на строку.
-- seq — место в порядке выдачи; ставится при выдаче уже завершённым изменениям: номер, взятый при записи, мог бы
-- появиться позже большего, и компьютер его пропустил бы.
CREATE TABLE sync_feed (
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    tbl text NOT NULL,
    pk jsonb NOT NULL,
    -- Порядок записи внутри ещё не пронумерованных.
    n bigserial,
    seq bigint,
    -- Компьютер, с которого изменение пришло как есть: ему оно не нужно. Пусто — изменил сам сервер.
    device_id uuid,
    PRIMARY KEY (tenant_id, tbl, pk)
);
CREATE INDEX sync_feed_seq ON sync_feed (tenant_id, seq);
CREATE INDEX sync_feed_new ON sync_feed (tenant_id, n) WHERE seq IS NULL;
CREATE SEQUENCE sync_feed_order;
GRANT USAGE ON SEQUENCE sync_feed_order, sync_feed_n_seq TO retail_app;
ALTER TABLE sync_feed ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sync_feed USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- ПК: докуда получены изменения и для какой версии таблиц (программа обновилась — сверка заново).
ALTER TABLE sync_state ADD COLUMN pulled bigint, ADD COLUMN pulled_schema text;
-- ПК: строки, которые пока не легли в базу (например, такой же артикул здесь ещё не исправлен); пробуются снова.
CREATE TABLE sync_missed (
    tbl text NOT NULL,
    pk jsonb NOT NULL,
    row jsonb,
    error text NOT NULL,
    tried_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tbl, pk)
);

-- Запись изменения строки: на ПК — в sync_log, на сервере учёта — в sync_feed. Полученное обменом на ПК и
-- восстановление из копии не записываются (retail.sync_quiet = 'on').
CREATE OR REPLACE FUNCTION sync_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    r jsonb;
    o jsonb;
    k jsonb := '{}';
    ko jsonb := '{}';
    c text;
BEGIN
    IF current_setting('retail.node', true) IS DISTINCT FROM 'local' THEN
        IF current_setting('retail.sync_quiet', true) IS DISTINCT FROM 'on' THEN
            IF TG_OP <> 'INSERT' THEN
                o := to_jsonb(OLD);
                FOREACH c IN ARRAY TG_ARGV LOOP ko := ko || jsonb_build_object(c, o -> c); END LOOP;
            END IF;
            IF TG_OP <> 'DELETE' THEN
                r := to_jsonb(NEW);
                IF r = o THEN
                    RETURN NULL;
                END IF;
                FOREACH c IN ARRAY TG_ARGV LOOP k := k || jsonb_build_object(c, r -> c); END LOOP;
                PERFORM sync_feed_add(TG_TABLE_NAME, k, r);
            END IF;
            IF TG_OP <> 'INSERT' AND ko <> k THEN
                PERFORM sync_feed_add(TG_TABLE_NAME, ko, o);
            END IF;
        END IF;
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

-- Магазин удаляют целиком — журнал не нужен, строки магазина уже нет.
CREATE FUNCTION sync_feed_add(t text, k jsonb, r jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    INSERT INTO sync_feed (tenant_id, tbl, pk, device_id)
    SELECT x.id, t, k, nullif(current_setting('retail.sync_device', true), '')::uuid
      FROM tenants x WHERE x.id = (r ->> CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END)::uuid
    ON CONFLICT (tenant_id, tbl, pk) DO UPDATE
       SET n = nextval('sync_feed_n_seq'), seq = NULL, device_id = EXCLUDED.device_id;
$$;

-- Таблицы, которые ведёт только сервер: с ПК не уходят, на ПК приходят.
CREATE FUNCTION sync_capture_server() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    r jsonb;
    k jsonb := '{}';
    c text;
BEGIN
    IF current_setting('retail.node', true) IS NOT DISTINCT FROM 'local'
       OR current_setting('retail.sync_quiet', true) IS NOT DISTINCT FROM 'on' THEN
        RETURN NULL;
    END IF;
    r := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    -- Время последней связи компьютера меняется постоянно и другим не нужно.
    IF TG_OP = 'UPDATE' AND r - 'last_seen_at' - 'updated_at' = to_jsonb(OLD) - 'last_seen_at' - 'updated_at' THEN
        RETURN NULL;
    END IF;
    FOREACH c IN ARRAY TG_ARGV LOOP k := k || jsonb_build_object(c, r -> c); END LOOP;
    PERFORM sync_feed_add(TG_TABLE_NAME, k, r);
    RETURN NULL;
END;
$$;
-- Новая таблица, которую ведёт сервер, — в своей миграции вызвать sync_track_server('<таблица>').
CREATE FUNCTION sync_track_server(t text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    cols text;
BEGIN
    SELECT string_agg(quote_literal(a.attname), ', ' ORDER BY array_position(i.indkey, a.attnum))
      INTO cols
      FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
     WHERE i.indrelid = t::regclass AND i.indisprimary;
    EXECUTE format('CREATE TRIGGER sync_capture_server AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture_server(%s)', t, cols);
END;
$$;
SELECT sync_track_server('devices');
SELECT sync_track_server('tenant_modules');
