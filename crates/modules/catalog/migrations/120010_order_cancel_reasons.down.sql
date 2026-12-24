DROP FUNCTION IF EXISTS catalog_order_reasons(uuid);
DELETE FROM reasons WHERE operation = 'order_cancel';
ALTER TABLE reasons DROP CONSTRAINT reasons_operation_check;
ALTER TABLE reasons ADD CONSTRAINT reasons_operation_check CHECK (operation IN
    ('writeoff', 'return', 'revalue', 'cash_diff', 'cash_in', 'cash_out', 'unpost'));
