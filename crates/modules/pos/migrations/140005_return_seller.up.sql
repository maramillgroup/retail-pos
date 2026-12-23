-- Возврат записывается на продавца исходного чека (замечание 428): уже проведённые возвраты без продавца — тоже.
-- Каждое изменение — в журнал действий.
CREATE TEMP TABLE return_sellers ON COMMIT DROP AS
SELECT c.id, c.tenant_id, o.seller_id
FROM pos_checks c
JOIN pos_checks o ON o.id = c.original_check_id
WHERE c.kind = 'return' AND c.seller_id IS NULL AND o.seller_id IS NOT NULL;

INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
SELECT gen_random_uuid(), tenant_id, 'pos_checks', id, 'update', 'none',
       jsonb_build_object('seller_id', seller_id),
       'Продавец возврата — из исходного чека'
FROM return_sellers;

UPDATE pos_checks c SET seller_id = s.seller_id FROM return_sellers s WHERE c.id = s.id;
