-- Магазины сервера — для события, общего для всех: вышла новая версия программы (ADR-0105). Только id.
CREATE FUNCTION notify_all_tenants()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT id FROM tenants ORDER BY created_at
$$;
REVOKE ALL ON FUNCTION notify_all_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_all_tenants() TO retail_app;
