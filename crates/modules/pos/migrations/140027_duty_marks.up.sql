-- «На смене» — одна отметка для всех сотрудников (решение владельца 29.12.2026, ADR-0128). У кого есть право продавать, тот
-- числится в кассе (`shift_staff`); остальные и те, кто пришёл до открытия кассы, — здесь.
CREATE TABLE duty_marks (
    id            uuid PRIMARY KEY,
    tenant_id     uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    user_id       uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    started_at    timestamptz NOT NULL,
    ended_at      timestamptz,
    confirmed_by  text NOT NULL CHECK (confirmed_by IN ('badge', 'pin'))
);
-- Не уникальный: два компьютера без связи отметят одного сотрудника дважды, время считается один раз (ADR-0063).
CREATE INDEX duty_marks_open ON duty_marks (user_id) WHERE ended_at IS NULL;
CREATE INDEX duty_marks_ended ON duty_marks (user_id, ended_at);
ALTER TABLE duty_marks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON duty_marks USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Время на смене целиком: сотрудник пришёл раньше, чем открыли кассу, — это одна отметка, а не две. Отметка вне кассы, которую
-- забыли закончить, заканчивается в полночь; отметка в кассе — вместе со сменой кассы.
CREATE VIEW work_marks WITH (security_invoker = true) AS
SELECT s.tenant_id, s.user_id, s.shift_id, coalesce(d.started_at, s.started_at) AS started_at, s.ended_at
FROM shift_staff s
     LEFT JOIN LATERAL (SELECT min(m.started_at) AS started_at FROM duty_marks m
                        WHERE m.user_id = s.user_id AND m.ended_at = s.started_at) d ON true
UNION ALL
SELECT d.tenant_id, d.user_id, NULL, d.started_at,
       coalesce(d.ended_at, CASE WHEN now() >= x.midnight THEN x.midnight END)
FROM duty_marks d JOIN tenants t ON t.id = d.tenant_id
     CROSS JOIN LATERAL (SELECT ((d.started_at AT TIME ZONE t.timezone)::date + 1)::timestamp AT TIME ZONE t.timezone AS midnight) x
WHERE NOT EXISTS (SELECT FROM shift_staff s WHERE s.user_id = d.user_id AND s.started_at = d.ended_at);
GRANT SELECT ON work_marks TO retail_app;
