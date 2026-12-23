-- Таблицы инвентаризации уходят на сервер, как остальные (ADR-0044, ADR-0052).
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['inventory_counters', 'inventory_counts', 'inventory_scans', 'inventory_regrade_off',
                             'inventory_results', 'inventory_reviews'] LOOP
        PERFORM sync_track(t);
    END LOOP;
END;
$$;
