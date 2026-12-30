-- Полную начинают и без связи (ADR-0147), поэтому две могли начаться на разных устройствах. Что полная одна, проверяет
-- программа при начале, а при проведении — что другая остатки ещё не исправила. С индексом обмен бы остановился.
DROP INDEX documents_one_full_inventory;
CREATE INDEX documents_open_inventory ON documents (store_id)
    WHERE doc_type = 'inventory' AND status IN ('counting', 'review');
