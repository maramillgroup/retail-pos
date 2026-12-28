-- Названия ролей магазина не повторяются без учёта регистра и лишних пробелов, «Владелец» — только у роли владельца
-- (ADR-0116). Дальше за этим следит сервер. Уже существующие повторы не объединяются: у второй роли к названию
-- добавляется номер — «Кассир 2». Порядок один и тот же на сервере и на компьютерах, поэтому названия совпадут.
DO $$
DECLARE
    r record;
    clean text;
    want text;
    n integer;
BEGIN
    FOR r IN SELECT id, tenant_id, code, name, created_at FROM roles
             ORDER BY tenant_id, (code = 'owner') DESC, (code <> 'custom') DESC, created_at, id
    LOOP
        clean := btrim(regexp_replace(r.name, '[\s\u00a0]+', ' ', 'g'));
        IF clean = '' THEN
            clean := r.name;
        END IF;
        want := clean;
        n := 1;
        WHILE (r.code <> 'owner' AND app_lower(want) IN ('владелец', 'иесі', 'дүкен иесі'))
              OR EXISTS (
                  SELECT FROM roles o
                  WHERE o.tenant_id = r.tenant_id AND o.id <> r.id
                    AND app_lower(btrim(regexp_replace(o.name, '[\s\u00a0]+', ' ', 'g'))) = app_lower(want)
                    -- Чистое название остаётся у первой роли, номер — у следующей.
                    AND (n > 1 OR o.name = want
                         OR (o.code <> 'owner', o.code = 'custom', o.created_at, o.id)
                            < (r.code <> 'owner', r.code = 'custom', r.created_at, r.id)))
        LOOP
            n := n + 1;
            want := rtrim(left(clean, 39 - length(n::text))) || ' ' || n;
        END LOOP;
        IF want <> r.name THEN
            UPDATE roles SET name = want, updated_at = now(), version = version + 1 WHERE id = r.id;
            INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
            VALUES (gen_random_uuid(), r.tenant_id, 'roles', r.id, 'update', 'none',
                    jsonb_build_object('name', jsonb_build_array(r.name, want)),
                    'Повтор названия роли убран миграцией (ADR-0116)');
        END IF;
    END LOOP;
END $$;
