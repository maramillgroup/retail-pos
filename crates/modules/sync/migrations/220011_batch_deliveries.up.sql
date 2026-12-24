-- Доставка по партиям (модуль stock, миграция 130016) уходит в обмен.
SELECT sync_track('batch_deliveries');
-- ПК: когда получены вести о других компьютерах и когда начат последний полный приём изменений. Приём позже вестей —
-- значит, получено всё, что они к тому времени передали (закрытие месяца, ADR-0067).
ALTER TABLE sync_state ADD COLUMN links_at timestamptz, ADD COLUMN pulled_at timestamptz;
