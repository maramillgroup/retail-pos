-- Подписку и счета ведёт сервер; изменения приходят на компьютеры магазина обменом (ADR-0063).
SELECT sync_track_server('subscriptions');
SELECT sync_track_server('invoices');
