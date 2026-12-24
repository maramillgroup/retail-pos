-- Право «Изменить имя, размеры и заметку покупателя» (ADR-0066, решение владельца 24.12.2026): у встроенных ролей
-- владельца и управляющего. Свои роли магазина не меняются: право им даёт владелец в «Роли и права».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'sales.customers.edit', 'all', false
FROM roles r
WHERE r.code IN ('owner', 'manager')
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'sales.customers.edit');
