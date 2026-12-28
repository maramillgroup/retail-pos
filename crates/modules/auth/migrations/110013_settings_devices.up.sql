-- Право «Устройства» (ADR-0107): сделать устройство личным или общим. По умолчанию — только у владельца магазина, с PIN.
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT r.tenant_id, r.id, 'settings.devices', 'all', true
FROM roles r
WHERE r.code = 'owner'
  AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission = 'settings.devices');
