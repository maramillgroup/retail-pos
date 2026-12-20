-- «Другое» в причинах возврата, расхождения кассы, внесения и изъятия (замечание 286 к b1.9): системная причина,
-- текст — у документа (возврат, закрытие смены, примечание кассовой операции).
INSERT INTO reasons (id, tenant_id, operation, name, is_system)
SELECT gen_random_uuid(), t.id, op, 'другое', true
FROM tenants t CROSS JOIN unnest(ARRAY['return', 'cash_diff', 'cash_in', 'cash_out']) AS op
ON CONFLICT (tenant_id, operation, name) DO NOTHING;
