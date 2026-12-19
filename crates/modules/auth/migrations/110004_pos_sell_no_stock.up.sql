-- Право «Продажа без остатка» (ADR-0038 п. 8): у встроенных ролей владельца и управляющего — с PIN, у продавца нет.
-- Свои роли магазина не меняются: право им даёт владелец в «Роли и права».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'pos.sell.no_stock', 'all', true
FROM roles r
WHERE r.code IN ('owner', 'manager')
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'pos.sell.no_stock');
