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

DROP FUNCTION sync_feed_put(text, jsonb, jsonb, text[]);
