-- «Другое» в причинах списания (ТЗ 7.6, ADR-0019 п. 2): системная причина, текст — в строке документа.
INSERT INTO reasons (id, tenant_id, operation, name, is_system)
SELECT gen_random_uuid(), t.id, 'writeoff', 'другое', true FROM tenants t
ON CONFLICT (tenant_id, operation, name) DO NOTHING;
