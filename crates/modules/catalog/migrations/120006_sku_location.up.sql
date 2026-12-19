-- Место у каждой коробки — у размера (ADR-0036 п. 7, замечание 212 к b1.7). Место товара остаётся «местом по
-- умолчанию»: форма товара и приход заполняют им все размеры. Нынешнее место товара переходит на все его размеры.
ALTER TABLE skus ADD COLUMN location_id uuid REFERENCES locations ON DELETE RESTRICT;
UPDATE skus s SET location_id = p.location_id FROM products p WHERE p.id = s.product_id AND p.location_id IS NOT NULL;
CREATE INDEX skus_location ON skus (location_id) WHERE location_id IS NOT NULL;
