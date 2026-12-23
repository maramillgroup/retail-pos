INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'pos.discount.manual', 'all', true
FROM roles r
WHERE r.code IN ('owner', 'manager')
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'pos.discount.manual');
ALTER TABLE users DROP COLUMN discount_max_bp;
