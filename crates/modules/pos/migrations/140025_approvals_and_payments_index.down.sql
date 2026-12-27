DROP INDEX pos_check_payments_check;
DELETE FROM pos_approvals WHERE confirmed_by = 'none';
ALTER TABLE pos_approvals DROP CONSTRAINT pos_approvals_confirmed_by_check;
ALTER TABLE pos_approvals ADD CONSTRAINT pos_approvals_confirmed_by_check CHECK (confirmed_by IN ('badge', 'pin'));
