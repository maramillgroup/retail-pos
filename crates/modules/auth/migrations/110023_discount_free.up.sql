-- Ручная скидка до этого размера — без PIN-кода, даже если он у роли включён (ADR-0142); пусто — код при любой скидке.
-- Без NOT NULL: строка с ПК прежней версии колонки не содержит.
ALTER TABLE roles ADD COLUMN discount_free_bp integer CHECK (discount_free_bp BETWEEN 0 AND 10000);
