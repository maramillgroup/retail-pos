-- Город и e-mail покупателя: необязательные поля анкеты, для онлайн-заказов и электронного чека (ADR-0066).
ALTER TABLE customers
    ADD COLUMN city   text CHECK (char_length(city) BETWEEN 1 AND 60),
    ADD COLUMN email  text CHECK (char_length(email) BETWEEN 3 AND 254);
ALTER TABLE customers
    ADD CONSTRAINT customers_erased_contacts CHECK (anonymized_at IS NULL OR (city IS NULL AND email IS NULL));
