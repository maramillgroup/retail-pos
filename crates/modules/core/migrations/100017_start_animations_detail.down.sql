ALTER TABLE stores ALTER COLUMN start_animation SET DEFAULT 'particles';
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE stores SET start_animation = CASE start_animation WHEN 'firework' THEN 'liquid' ELSE 'particles' END
    WHERE start_animation IN ('stroke', 'firework', 'lace');
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;
