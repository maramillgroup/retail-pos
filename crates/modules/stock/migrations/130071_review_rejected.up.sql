-- «Отклонить» на «На проверке» (замечание 542 к b1.17, ADR-0085): строка закрывается без изменения остатка.
ALTER TABLE inventory_reviews DROP CONSTRAINT inventory_reviews_closed_how_check;
ALTER TABLE inventory_reviews ADD CONSTRAINT inventory_reviews_closed_how_check
    CHECK (closed_how IN ('found', 'recount', 'confirmed', 'full', 'rejected'));
