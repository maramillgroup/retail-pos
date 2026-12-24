-- Заказы онлайн (модуль sales, миграция 150020) уходят в обмен.
DO $$
BEGIN
    PERFORM sync_track('orders');
    PERFORM sync_track('order_lines');
    PERFORM sync_track('order_counters');
END $$;
