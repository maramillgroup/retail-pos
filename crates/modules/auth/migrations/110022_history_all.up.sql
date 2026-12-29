-- Право видеть в «Истории» действия всех сотрудников (ADR-0135): у встроенных ролей владельца и управляющего есть, у
-- продавца нет. Свои роли магазина не меняются: право им даёт владелец в «Роли и права».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'staff.history.all', 'all', false
FROM roles r
WHERE r.code IN ('owner', 'manager')
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'staff.history.all');
