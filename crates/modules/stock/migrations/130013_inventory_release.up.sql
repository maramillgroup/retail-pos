-- Место освобождено: сотрудник не закончил счёт, место считает другой (вопросы 119 и 124, ADR-0060).
-- У такой попытки `voided` = true, `finished_at` — последнее сканирование; посчитанное остаётся для отметки.
ALTER TABLE inventory_counts
    ADD COLUMN released_at timestamptz,
    ADD COLUMN released_by uuid,
    ADD CONSTRAINT inventory_counts_released CHECK ((released_at IS NULL) = (released_by IS NULL));
