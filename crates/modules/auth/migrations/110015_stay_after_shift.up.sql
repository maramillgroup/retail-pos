-- После закрытия смены сотрудник остаётся в программе (замечание 1145, ADR-0113): «Блокировать после закрытия смены» по
-- умолчанию выключено. Прежнее «включено» сохранялось вместе с любой правкой этих настроек, поэтому выключается везде,
-- кроме магазинов, где его выключали и включили обратно, — это видно по журналу. На компьютере магазина ничего не меняется:
-- настройку присылает сервер учёта.
DO $$
DECLARE
    on_server boolean := true;
BEGIN
    IF to_regclass('sync_state') IS NOT NULL THEN
        EXECUTE 'SELECT NOT EXISTS (SELECT 1 FROM sync_state)' INTO on_server;
    END IF;
    IF on_server THEN
        UPDATE settings s
        SET value = jsonb_set(s.value, '{lock_after_shift}', 'false'), updated_at = now(), version = s.version + 1
        WHERE s.key = 'security' AND s.value->>'lock_after_shift' = 'true'
          AND NOT EXISTS (
              SELECT 1 FROM audit_log a
              WHERE a.tenant_id = s.tenant_id AND a.entity = 'stores'
                AND a.diff #>> '{security,from,lock_after_shift}' = 'false'
                AND a.diff #>> '{security,to,lock_after_shift}' = 'true');
    END IF;
END;
$$;
