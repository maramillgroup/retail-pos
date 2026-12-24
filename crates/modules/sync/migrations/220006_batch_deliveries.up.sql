-- Доставка по партиям (модуль stock, миграция 130016) уходит в обмен.
SELECT sync_track('batch_deliveries');
