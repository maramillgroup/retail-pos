-- «Частицы» и «Жидкость» убраны (ADR-0089, п. 4): вместо них «Росчерк» и «Фейерверк». Меняет каждый компьютер и сервер у
-- себя, в обмен не идёт.
ALTER TABLE stores ALTER COLUMN start_animation SET DEFAULT 'stroke';
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    UPDATE stores SET start_animation = CASE start_animation WHEN 'liquid' THEN 'firework' ELSE 'stroke' END
    WHERE start_animation IN ('particles', 'liquid');
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;
