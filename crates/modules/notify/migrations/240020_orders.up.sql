-- Заказы онлайн, о которых пора напомнить (ADR-0072): товара не хватает или заказ долго не забирают. Фоновая проверка
-- идёт по всем магазинам сразу, мимо RLS; личных данных функция не отдаёт.
CREATE FUNCTION notify_waiting_orders()
RETURNS TABLE (tenant_id uuid, store_id uuid, order_id uuid, number integer, days integer, short boolean, local_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT o.tenant_id, o.store_id, o.id, o.number, extract(day FROM now() - o.created_at)::integer,
           EXISTS (SELECT 1 FROM order_shortages s WHERE s.order_id = o.id),
           (now() AT TIME ZONE t.timezone)::date
    FROM orders o JOIN tenants t ON t.id = o.tenant_id
    WHERE EXISTS (SELECT 1 FROM stock_reserves r WHERE r.order_id = o.id)
$$;
GRANT EXECUTE ON FUNCTION notify_waiting_orders() TO retail_app;
