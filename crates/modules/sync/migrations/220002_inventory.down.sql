DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['inventory_counters', 'inventory_counts', 'inventory_scans', 'inventory_regrade_off',
                             'inventory_results', 'inventory_reviews'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS sync_capture ON %I', t);
    END LOOP;
END;
$$;
