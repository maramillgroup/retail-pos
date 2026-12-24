-- Номер этого компьютера для новых номеров (ADR-0063). На сервере учёта — 0: его номера прежние, без приставки.
CREATE FUNCTION node_no() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    n integer;
BEGIN
    IF current_setting('retail.node', true) IS DISTINCT FROM 'local' THEN
        RETURN 0;
    END IF;
    SELECT d.number INTO n FROM sync_state s JOIN devices d ON d.id = s.device_id WHERE s.id = 1;
    IF coalesce(n, 0) = 0 THEN
        RAISE EXCEPTION 'у этого компьютера нет номера: база не связана с сервером';
    END IF;
    RETURN n;
END;
$$;

-- В ключе счётчиков появился номер компьютера: журналу изменений нужен новый ключ.
SELECT sync_track('doc_counters');
SELECT sync_track('pos_counters');
