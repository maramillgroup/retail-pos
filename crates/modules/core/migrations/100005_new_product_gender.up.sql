-- «Пол новых товаров» магазина (ADR-0036 п. 3, замечание 172 к b1.7): женский, мужской или не заполнять (NULL).
ALTER TABLE stores ADD COLUMN new_product_gender text CHECK (new_product_gender IN ('female', 'male'));
