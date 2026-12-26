-- Общие продажи — только между теми, кто вправе продавать (замечание 704, решение владельца 26.12.2026; ADR-0080).
-- Правило записано в самом чеке: `day_sellers` и `month_sellers` — новые чеки, `day` и `month` — прежние, между всеми
-- работавшими, их доли не меняются. Участников считает pos_check_sellers (миграция 250005 модуля staff).
ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_share_by_check;
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_share_by_check
    CHECK (share_by IS NULL OR (share_by IN ('day', 'month', 'day_sellers', 'month_sellers') AND seller_id IS NULL));
