-- Телефон — отдельная касса магазина (ADR-0094). Своей базы у него нет: операции выполняет сервер учёта, и номер
-- телефона входит в номера его чеков, смен и документов так же, как номер компьютера. `retail.device` — устройство,
-- от которого пришёл запрос (`platform::Db::tenant_tx`).
CREATE OR REPLACE FUNCTION node_no() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    n integer;
BEGIN
    IF current_setting('retail.node', true) IS DISTINCT FROM 'local' THEN
        SELECT d.number INTO n FROM devices d
        WHERE d.id = nullif(current_setting('retail.device', true), '')::uuid AND d.platform IN ('android', 'ios');
        RETURN coalesce(n, 0);
    END IF;
    SELECT d.number INTO n FROM sync_state s JOIN devices d ON d.id = s.device_id WHERE s.id = 1;
    IF coalesce(n, 0) = 0 THEN
        RAISE EXCEPTION 'у этого компьютера нет номера: база не связана с сервером' USING ERRCODE = 'RP001';
    END IF;
    RETURN n;
END;
$$;
