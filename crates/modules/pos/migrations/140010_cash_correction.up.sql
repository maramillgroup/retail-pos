-- Поправка расхода «из кассы» после закрытия смены (вопрос 163, ADR-0067): само изъятие и итоги смены не меняются,
-- исправленная сумма хранится рядом. 0 — деньги из кассы на этот расход не брали.
ALTER TABLE cash_operations
    ADD COLUMN corrected_amount bigint CHECK (corrected_amount >= 0),
    ADD COLUMN corrected_at timestamptz,
    ADD COLUMN corrected_by uuid REFERENCES users ON DELETE RESTRICT,
    ADD CHECK ((corrected_amount IS NULL) = (corrected_at IS NULL) AND (corrected_amount IS NULL) = (corrected_by IS NULL));
CREATE INDEX cash_operations_expense ON cash_operations (expense_id) WHERE expense_id IS NOT NULL;
