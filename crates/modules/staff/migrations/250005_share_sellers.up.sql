-- Замечание 704 (решение владельца 26.12.2026, ADR-0080): в чеках `day_sellers` и `month_sellers` доля достаётся тем, кто
-- вправе продавать. Отметиться на смене можно только с этим правом, поэтому отметка его подтверждает и после смены роли;
-- для дня, вписанного в табель без отметки, решает право роли сейчас. Чеки `day` и `month` делятся по-прежнему.
CREATE OR REPLACE VIEW pos_check_sellers WITH (security_invoker = true) AS
WITH marks AS (
    SELECT DISTINCT h.store_id, s.shift_id, (s.started_at AT TIME ZONE t.timezone)::date AS day, s.user_id
    FROM shift_staff s JOIN shifts h ON h.id = s.shift_id JOIN tenants t ON t.id = s.tenant_id
), worked AS (
    SELECT m.store_id, m.day, m.user_id, true AS sells FROM marks m
    WHERE NOT EXISTS (SELECT 1 FROM timesheet_days f WHERE f.user_id = m.user_id AND f.day = m.day AND f.kind <> 'work')
    UNION
    -- Рабочий день, вписанный в табель без отметки в кассе.
    SELECT st.id, f.day, f.user_id,
           EXISTS (SELECT 1 FROM users u JOIN role_permissions p ON p.role_id = u.role_id
                   WHERE u.id = f.user_id AND p.permission = 'pos.sell')
    FROM timesheet_days f JOIN stores st ON st.tenant_id = f.tenant_id
    WHERE f.kind = 'work' AND NOT EXISTS (SELECT 1 FROM marks m WHERE m.user_id = f.user_id AND m.day = f.day)
), groups AS (
    SELECT 'day' AS share_by, store_id, day AS since, user_id FROM worked
    UNION
    SELECT 'month', store_id, date_trunc('month', day::timestamp)::date, user_id FROM worked
    UNION
    SELECT 'day_sellers', store_id, day, user_id FROM worked WHERE sells
    UNION
    SELECT 'month_sellers', store_id, date_trunc('month', day::timestamp)::date, user_id FROM worked WHERE sells
), group_all AS (
    SELECT g.*, r.code = 'owner' AS boss,
           bool_and(r.code = 'owner') OVER (PARTITION BY g.share_by, g.store_id, g.since) AS only_boss
    FROM groups g JOIN users u ON u.id = g.user_id JOIN roles r ON r.id = u.role_id
), group_share AS (
    SELECT share_by, store_id, since, user_id,
           row_number() OVER (PARTITION BY share_by, store_id, since ORDER BY user_id) - 1 AS k,
           count(*) OVER (PARTITION BY share_by, store_id, since) AS n
    FROM group_all WHERE NOT boss OR only_boss
), shift_all AS (
    SELECT m.shift_id, m.user_id, r.code = 'owner' AS boss,
           bool_and(r.code = 'owner') OVER (PARTITION BY m.shift_id) AS only_boss
    FROM (SELECT DISTINCT shift_id, user_id FROM marks) m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = u.role_id
), shift_share AS (
    SELECT shift_id, user_id, row_number() OVER (PARTITION BY shift_id ORDER BY user_id) - 1 AS k,
           count(*) OVER (PARTITION BY shift_id) AS n
    FROM shift_all WHERE NOT boss OR only_boss
)
SELECT c.id AS check_id, c.tenant_id, coalesce(d.user_id, w.user_id, c.seller_id) AS user_id,
       coalesce(d.k, w.k, 0) AS k, coalesce(d.n, w.n, 1) AS n,
       -- Доля чека складывается из долей строк, как в зарплате: отчёты сходятся с ней до минимальной единицы.
       CASE WHEN coalesce(d.n, w.n, 1) = 1 THEN c.total
            ELSE (SELECT coalesce(sum(share_of(l.amount, coalesce(d.k, w.k), coalesce(d.n, w.n))), 0)::bigint
                  FROM pos_check_lines l WHERE l.check_id = c.id) END AS amount
FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
     -- Возврат делится как продажа: по дню и смене исходного чека (способ — тот же).
     LEFT JOIN pos_checks o ON o.id = c.original_check_id
     JOIN shifts h ON h.id = coalesce(o.shift_id, c.shift_id)
     -- Продажа после полуночи относится ко дню открытия смены; смена дольше 16 часов — вероятно, забыта (замечание 497).
     CROSS JOIN LATERAL (
         SELECT (CASE WHEN coalesce(o.at, c.at) < h.opened_at + interval '16 hours' THEN h.opened_at
                      ELSE coalesce(o.at, c.at) END AT TIME ZONE t.timezone)::date AS day) sold
     LEFT JOIN group_share d ON d.share_by = c.share_by AND d.store_id = c.store_id
          AND d.since = CASE WHEN c.share_by LIKE 'month%' THEN date_trunc('month', sold.day::timestamp)::date ELSE sold.day END
     -- Никто не отмечался (забытая смена) — делят те, кто отмечен на этой смене.
     LEFT JOIN shift_share w ON c.share_by IS NOT NULL AND d.user_id IS NULL AND w.shift_id = h.id;
