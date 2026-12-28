DROP FUNCTION user_rights(uuid);
DELETE FROM role_permissions WHERE permission IN ('pos.cash_out', 'pos.line.remove');
ALTER TABLE users DROP COLUMN return_max;
ALTER TABLE users DROP COLUMN rights;
ALTER TABLE roles DROP COLUMN discount_pin;
ALTER TABLE roles DROP COLUMN confirm_personal;
ALTER TABLE roles DROP COLUMN denied;
