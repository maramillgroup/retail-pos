-- Уже отклонённые строки остаются как есть, новых не появится.
ALTER TABLE inventory_reviews DROP CONSTRAINT inventory_reviews_closed_how_check;
ALTER TABLE inventory_reviews ADD CONSTRAINT inventory_reviews_closed_how_check
    CHECK (closed_how IN ('found', 'recount', 'confirmed', 'full')) NOT VALID;
