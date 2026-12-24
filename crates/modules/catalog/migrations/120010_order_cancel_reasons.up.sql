-- Причины отмены заказа (ТЗ §9.3; ADR-0072). Номер строки считается из магазина и названия: на сервере и на каждом
-- компьютере он один и тот же.
ALTER TABLE reasons DROP CONSTRAINT reasons_operation_check;
ALTER TABLE reasons ADD CONSTRAINT reasons_operation_check CHECK (operation IN
    ('writeoff', 'return', 'revalue', 'cash_diff', 'cash_in', 'cash_out', 'unpost', 'order_cancel'));

CREATE FUNCTION catalog_order_reasons(tenant uuid) RETURNS void LANGUAGE sql AS $$
    INSERT INTO reasons (id, tenant_id, operation, name, is_system)
    SELECT md5(tenant::text || ':order_cancel:' || nm)::uuid, tenant, 'order_cancel', nm, true
    FROM unnest(ARRAY['покупатель передумал', 'не забрал вовремя', 'нет товара', 'ошибка в заказе', 'другое']) AS nm
    ON CONFLICT (tenant_id, operation, name) DO NOTHING
$$;
GRANT EXECUTE ON FUNCTION catalog_order_reasons(uuid) TO retail_app;
SELECT catalog_order_reasons(id) FROM tenants;
