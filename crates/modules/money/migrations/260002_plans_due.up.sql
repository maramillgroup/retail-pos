-- Ежемесячные расходы, срок которых наступил, а за этот месяц ещё не записаны и не пропущены (ADR-0067), — для
-- уведомлений (ADR-0084). Проверка идёт по всем магазинам сразу, мимо RLS.
CREATE FUNCTION money_plans_due()
RETURNS TABLE (tenant_id uuid, store_id uuid, plan_id uuid, category text, amount bigint, month date, due_day date, local_minute integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT p.tenant_id, p.store_id, p.id, c.name, p.amount, m.month, d.due_day,
           (extract(hour FROM l.at) * 60 + extract(minute FROM l.at))::integer
    FROM expense_plans p JOIN expense_categories c ON c.id = p.category_id JOIN tenants t ON t.id = p.tenant_id
    CROSS JOIN LATERAL (SELECT now() AT TIME ZONE t.timezone AS at) l
    CROSS JOIN LATERAL (SELECT date_trunc('month', l.at)::date AS month) m
    CROSS JOIN LATERAL (SELECT least(m.month + p.day - 1, (m.month + interval '1 month - 1 day')::date) AS due_day) d
    WHERE p.stopped_at IS NULL AND p.since <= m.month AND l.at::date >= d.due_day
      AND NOT EXISTS (SELECT 1 FROM expense_plan_months x WHERE x.plan_id = p.id AND x.month = m.month);
$$;
GRANT EXECUTE ON FUNCTION money_plans_due() TO retail_app;
