-- Ручная скидка — у сотрудника, а не у роли (вопросы 111, 115, 116; ADR-0055): наибольшая скидка в сотых долях
-- процента, пусто — скидка выключена. Колонка без NOT NULL: строка с ПК прежней версии её не содержит.
ALTER TABLE users ADD COLUMN discount_max_bp integer CHECK (discount_max_bp BETWEEN 1 AND 10000);

-- Уже заведённые: у кого роль разрешала скидку, у того она остаётся — владельцу без предела, остальным до 10 %.
UPDATE users u
SET discount_max_bp = CASE WHEN r.code = 'owner' THEN 10000 ELSE 1000 END
FROM roles r
WHERE r.id = u.role_id
  AND EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'pos.discount.manual');

INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
SELECT gen_random_uuid(), tenant_id, 'users', id, 'update', 'none',
       jsonb_build_object('event', 'update', 'changes', jsonb_build_array(
           jsonb_build_object('field', 'discount', 'old', NULL, 'new', discount_max_bp::text))),
       'Ручная скидка перенесена из роли миграцией (ADR-0055)'
FROM users WHERE discount_max_bp IS NOT NULL;

DELETE FROM role_permissions WHERE permission = 'pos.discount.manual';
