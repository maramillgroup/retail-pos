-- Проданное без остатка относится к партиям, которые пришли позже (ТЗ §7.3, ADR-0091): что ждёт пересчёта.
CREATE INDEX stock_moves_open_sales ON stock_moves (store_id, sku_id) WHERE batch_id IS NULL AND source_type = 'pos_sale';

-- Варианты всех магазинов, у которых есть и продажа без партии, и партия с остатком. Возвращённое не в счёт.
CREATE FUNCTION pos_open_sales()
RETURNS TABLE (tenant_id uuid, store_id uuid, sku_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT DISTINCT m.tenant_id, m.store_id, m.sku_id
    FROM (SELECT x.tenant_id, x.store_id, x.sku_id, x.source_line_id, -sum(x.qty) AS qty
          FROM stock_moves x WHERE x.batch_id IS NULL AND x.source_type = 'pos_sale' AND x.qty < 0
          GROUP BY 1, 2, 3, 4) m
    WHERE EXISTS (SELECT 1 FROM batches b WHERE b.store_id = m.store_id AND b.sku_id = m.sku_id AND b.qty_left > 0)
      AND m.qty > (SELECT coalesce(sum(r.qty), 0) FROM pos_check_lines l JOIN stock_moves r ON r.source_line_id = l.id
                   WHERE l.original_line_id = m.source_line_id AND r.batch_id IS NULL AND r.qty > 0);
$$;
REVOKE ALL ON FUNCTION pos_open_sales() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pos_open_sales() TO retail_app;
