DROP TRIGGER sync_capture_server ON tenant_modules;
DROP TRIGGER sync_capture_server ON devices;
DROP FUNCTION sync_track_server(text);
DROP FUNCTION sync_capture_server();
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
DROP FUNCTION sync_feed_add(text, jsonb, jsonb);
DROP TABLE sync_missed;
ALTER TABLE sync_state DROP COLUMN pulled, DROP COLUMN pulled_schema;
DROP TABLE sync_feed;
DROP SEQUENCE sync_feed_order;
