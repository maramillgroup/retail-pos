-- Покупатели и согласия (модуль sales, миграция 150001) уходят в обмен.
DO $$
BEGIN
    PERFORM sync_track('customers');
    PERFORM sync_track('customer_consents');
END $$;
