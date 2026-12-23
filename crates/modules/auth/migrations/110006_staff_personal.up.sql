-- Право «Личные данные сотрудников» — дата рождения и ИИН (ТЗ §9.7, решение владельца 23.12.2026): у встроенной роли
-- владельца. Свои роли магазина не меняются: право им даёт владелец в «Роли и права».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'staff.personal.view', 'all', false
FROM roles r
WHERE r.code = 'owner'
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'staff.personal.view');
