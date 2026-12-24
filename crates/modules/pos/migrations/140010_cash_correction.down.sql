DROP INDEX IF EXISTS cash_operations_expense;
ALTER TABLE cash_operations DROP COLUMN IF EXISTS corrected_amount, DROP COLUMN IF EXISTS corrected_at,
    DROP COLUMN IF EXISTS corrected_by;
