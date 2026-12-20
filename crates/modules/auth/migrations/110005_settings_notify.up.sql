-- Право «Настройки уведомлений» (ADR-0046 п. 7, 9): у встроенной роли владельца; без него в «Настройки › Уведомления»
-- — только своя роль. Свои роли магазина не меняются: право им даёт владелец в «Роли и права».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'settings.notify', 'all', false
FROM roles r
WHERE r.code = 'owner'
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'settings.notify');
