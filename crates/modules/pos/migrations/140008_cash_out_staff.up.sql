-- Аванс или зарплата из кассы (ADR-0070): кому выдали. Модуль staff читает такие изъятия как выплаты сотруднику.
ALTER TABLE cash_operations ADD COLUMN staff_id uuid REFERENCES users ON DELETE RESTRICT;
CREATE INDEX cash_operations_staff ON cash_operations (staff_id) WHERE staff_id IS NOT NULL;
