-- Исполнитель outbox (ТЗ §3.6, §12.2; замечание 226 к b1.8): ожидающие события всех магазинов — служебной
-- функцией, как поиск устройства (ADR-0009); сами события обрабатываются в транзакции своего магазина (RLS).
CREATE FUNCTION core_outbox_pending(p_limit integer)
RETURNS TABLE (id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT o.id, o.tenant_id FROM outbox o
    WHERE o.processed_at IS NULL AND o.attempts < 10
    ORDER BY o.created_at
    LIMIT p_limit
$$;
GRANT EXECUTE ON FUNCTION core_outbox_pending(integer) TO retail_app;
