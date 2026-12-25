-- Общие продажи (ADR-0080). Всё считается из отметок, табеля и чеков, готовых долей нет: данные второго компьютера и
-- исправленный табель сразу меняют доли, пока месяц зарплаты не закрыт.

-- Доля участника `k` (с нуля) из `n`: остаток от деления — по одной минимальной единице первым, сумма долей равна целому.
CREATE FUNCTION share_of(amount bigint, k bigint, n bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN amount / n + CASE WHEN k < amount % n THEN 1 ELSE 0 END;

-- На кого записан чек и сколько ему причитается. Личный — одна строка с продавцом (или без него), общий — по строке
-- на каждого, кто по табелю работал в день или месяц продажи (`share_by` чека). Новый способ деления — ещё одна ветка в
-- `groups`. Владелец в доле, только если работали одни владельцы.
CREATE VIEW pos_check_sellers WITH (security_invoker = true) AS
WITH marks AS (
    SELECT DISTINCT h.store_id, s.shift_id, (s.started_at AT TIME ZONE t.timezone)::date AS day, s.user_id
    FROM shift_staff s JOIN shifts h ON h.id = s.shift_id JOIN tenants t ON t.id = s.tenant_id
), worked AS (
    SELECT m.store_id, m.day, m.user_id FROM marks m
    WHERE NOT EXISTS (SELECT 1 FROM timesheet_days f WHERE f.user_id = m.user_id AND f.day = m.day AND f.kind <> 'work')
    UNION
    -- Рабочий день, вписанный в табель без отметки в кассе.
    SELECT st.id, f.day, f.user_id FROM timesheet_days f JOIN stores st ON st.tenant_id = f.tenant_id
    WHERE f.kind = 'work' AND NOT EXISTS (SELECT 1 FROM marks m WHERE m.user_id = f.user_id AND m.day = f.day)
), groups AS (
    SELECT 'day' AS share_by, store_id, day AS since, user_id FROM worked
    UNION
    SELECT 'month', store_id, date_trunc('month', day::timestamp)::date, user_id FROM worked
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
          AND d.since = CASE c.share_by WHEN 'month' THEN date_trunc('month', sold.day::timestamp)::date ELSE sold.day END
     -- Никто не отмечался (забытая смена) — делят те, кто отмечен на этой смене.
     LEFT JOIN shift_share w ON c.share_by IS NOT NULL AND d.user_id IS NULL AND w.shift_id = h.id;
