-- Новый набор анимаций запуска (ADR-0089, п. 4): из прежних остаётся «Пульсация», остальные — «Частицы». Меняет каждый
-- компьютер и сервер у себя, в обмен не идёт.
ALTER TABLE stores ALTER COLUMN start_animation SET DEFAULT 'particles';
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE stores SET start_animation = 'particles' WHERE start_animation <> 'pulse';
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;
