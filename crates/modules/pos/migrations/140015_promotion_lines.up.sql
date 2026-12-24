-- Продажи по акции: быстрый итог по строкам чеков (ADR-0065).
CREATE INDEX pos_check_lines_promotion ON pos_check_lines (promotion_id) WHERE promotion_id IS NOT NULL;
