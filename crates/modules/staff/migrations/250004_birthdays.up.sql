-- Дни рождения сотрудников сегодня и через 3 дня по времени магазина — для уведомлений (ADR-0084). Проверка идёт по всем
-- магазинам сразу, мимо RLS; года рождения функция не отдаёт. 29 февраля в обычный год — 28-го.
CREATE FUNCTION staff_birthdays_near()
RETURNS TABLE (tenant_id uuid, user_id uuid, name text, days integer, birthday date, local_minute integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT u.tenant_id, u.id, u.first_name || coalesce(' ' || nullif(u.last_name, ''), ''), d.days, l.at::date + d.days,
           (extract(hour FROM l.at) * 60 + extract(minute FROM l.at))::integer
    FROM staff_profiles p JOIN users u ON u.id = p.user_id JOIN tenants t ON t.id = u.tenant_id
    CROSS JOIN LATERAL (SELECT now() AT TIME ZONE t.timezone AS at) l
    CROSS JOIN (VALUES (0), (3)) d(days)
    WHERE u.access_closed_at IS NULL AND p.birth_date IS NOT NULL
      AND (p.birth_date + make_interval(years =>
              (extract(year FROM l.at::date + d.days) - extract(year FROM p.birth_date))::integer))::date = l.at::date + d.days;
$$;
GRANT EXECUTE ON FUNCTION staff_birthdays_near() TO retail_app;
