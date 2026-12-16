-- Тип, пол и сезон товара могут быть не указаны: товар из Excel без них грузится, поля дописываются потом в карточке
-- (решение заказчика, ADR-0028 п. 2). Пустое значение — NULL; проверка допустимых значений остаётся.
ALTER TABLE products ALTER COLUMN type_id DROP NOT NULL;
ALTER TABLE products ALTER COLUMN gender DROP NOT NULL;
ALTER TABLE products ALTER COLUMN season DROP NOT NULL;
