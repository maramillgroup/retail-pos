-- Общие продажи (ADR-0080): чек пробит без продавца, сумма делится поровну. Способ записан в самом чеке: другой способ
-- в настройках прошлых чеков не меняет. `day` — между работавшими в этот день, `month` — в этом месяце. Кто участники,
-- решает представление pos_check_sellers модуля staff (миграция 250003): ему нужен табель. Возврат — как чек продажи.
ALTER TABLE pos_checks ADD COLUMN share_by text;
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_share_by_check
    CHECK (share_by IS NULL OR (share_by IN ('day', 'month') AND seller_id IS NULL));
