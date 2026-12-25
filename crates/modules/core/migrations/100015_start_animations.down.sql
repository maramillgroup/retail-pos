ALTER TABLE stores ALTER COLUMN start_animation SET DEFAULT 'flash';
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE stores SET start_animation = 'flash' WHERE start_animation <> 'pulse';
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;
