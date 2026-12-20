DO $$
DECLARE
    t text;
BEGIN
    FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'sync_capture' LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS sync_capture ON %I', t);
    END LOOP;
END;
$$;
DROP FUNCTION IF EXISTS sync_track(text);
DROP FUNCTION IF EXISTS sync_capture();
DROP TABLE IF EXISTS sync_batches;
DROP TABLE IF EXISTS sync_state;
DROP TABLE IF EXISTS sync_log;
