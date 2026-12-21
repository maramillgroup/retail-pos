-- Демо-магазин, созданный старым демо-набором, остался с БИН 000000000000, который не проходит проверку
-- (замечания 234, 305). Демо-набор теперь ставит верный БИН 260040000011 — то же для уже созданных демо-магазинов.
-- Только магазины «Демо…» с нулевым БИН; каждое изменение — в журнал действий.
INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
SELECT gen_random_uuid(), id, 'tenants', id, 'update', 'none',
       jsonb_build_object('tax_id', jsonb_build_array(tax_id, '260040000011')),
       'Демо-БИН исправлен миграцией (замечание 234)'
FROM tenants
WHERE tax_id = '000000000000' AND name LIKE 'Демо%';

UPDATE tenants SET tax_id = '260040000011'
WHERE tax_id = '000000000000' AND name LIKE 'Демо%';
