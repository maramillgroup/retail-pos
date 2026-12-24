-- Правки одной строки на двух компьютерах соединяются по полям: действует последняя по времени правка каждого поля
-- (вопрос 128, ADR-0063).

-- ПК: какие поля изменила правка; пусто — новая строка.
ALTER TABLE sync_log ADD COLUMN cols text[];
-- Сервер: когда и на каком компьютере поле меняли последним — {"поле": {"at": время, "dev": компьютер}}.
ALTER TABLE sync_feed ADD COLUMN cols jsonb NOT NULL DEFAULT '{}';

-- Документ принадлежит компьютеру, на котором начат (вопрос 129).
ALTER TABLE documents ALTER COLUMN node SET DEFAULT node_no();

CREATE FUNCTION sync_changed(o jsonb, r jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(array_agg(x.key), '{}') FROM jsonb_each(r) x WHERE x.value IS DISTINCT FROM o -> x.key
$$;

CREATE FUNCTION sync_feed_cols(t text, k jsonb, r jsonb, changed text[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    UPDATE sync_feed f
       SET cols = f.cols || coalesce((
           SELECT jsonb_object_agg(c, jsonb_build_object(
                      'at', coalesce(nullif(current_setting('retail.sync_at', true), '')::timestamptz, clock_timestamp()),
                      'dev', nullif(current_setting('retail.sync_from', true), '')))
             FROM unnest(changed) c WHERE c NOT IN ('updated_at', 'updated_by', 'version')), '{}')
     WHERE f.tenant_id = (r ->> CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END)::uuid AND f.tbl = t AND f.pk = k;
$$;

CREATE OR REPLACE FUNCTION sync_feed_add(t text, k jsonb, r jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    INSERT INTO sync_feed (tenant_id, tbl, pk, device_id)
    SELECT x.id, t, k, nullif(current_setting('retail.sync_device', true), '')::uuid
      FROM tenants x WHERE x.id = (r ->> CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END)::uuid
    ON CONFLICT (tenant_id, tbl, pk) DO UPDATE
       SET n = nextval('sync_feed_n_seq'), seq = NULL,
           -- Прежнюю правку сделал другой компьютер, и этот мог её ещё не видеть: строка нужна и ему.
           device_id = CASE WHEN sync_feed.device_id = EXCLUDED.device_id THEN EXCLUDED.device_id END;
$$;

CREATE OR REPLACE FUNCTION sync_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    r jsonb;
    o jsonb;
    k jsonb := '{}';
    ko jsonb := '{}';
    c text;
    ch text[];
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
                IF TG_OP = 'UPDATE' THEN
                    PERFORM sync_feed_cols(TG_TABLE_NAME, k, r, sync_changed(o, r));
                END IF;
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
        IF r = o THEN
            RETURN NULL;
        END IF;
        FOREACH c IN ARRAY TG_ARGV LOOP ko := ko || jsonb_build_object(c, o -> c); END LOOP;
        -- Ключ строки изменился — на сервере прежняя строка удаляется.
        IF ko <> k THEN
            INSERT INTO sync_log (tbl, op, pk, row) VALUES (TG_TABLE_NAME, 'delete', ko, NULL);
        ELSE
            ch := sync_changed(o, r);
        END IF;
    END IF;
    INSERT INTO sync_log (tbl, op, pk, row, cols) VALUES (TG_TABLE_NAME, 'upsert', k, r, ch);
    RETURN NULL;
END;
$$;
