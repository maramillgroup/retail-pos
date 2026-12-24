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
CREATE OR REPLACE FUNCTION sync_feed_add(t text, k jsonb, r jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    INSERT INTO sync_feed (tenant_id, tbl, pk, device_id)
    SELECT x.id, t, k, nullif(current_setting('retail.sync_device', true), '')::uuid
      FROM tenants x WHERE x.id = (r ->> CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END)::uuid
    ON CONFLICT (tenant_id, tbl, pk) DO UPDATE
       SET n = nextval('sync_feed_n_seq'), seq = NULL, device_id = EXCLUDED.device_id;
$$;
DROP FUNCTION sync_feed_cols(text, jsonb, jsonb, text[]);
DROP FUNCTION sync_changed(jsonb, jsonb);
ALTER TABLE documents ALTER COLUMN node SET DEFAULT 0;
ALTER TABLE sync_feed DROP COLUMN cols;
ALTER TABLE sync_log DROP COLUMN cols;
