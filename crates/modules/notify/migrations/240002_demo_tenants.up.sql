-- Демо-магазины («Демо…») для команды `seed-demo-notify` (замечание 342): только их id, без данных магазинов.
CREATE FUNCTION notify_demo_tenants()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT id FROM tenants WHERE name LIKE 'Демо%' ORDER BY created_at
$$;
REVOKE ALL ON FUNCTION notify_demo_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_demo_tenants() TO retail_app;
