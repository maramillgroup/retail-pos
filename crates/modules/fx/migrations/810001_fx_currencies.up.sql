-- Модуль fx (этап 2), в этапе 1 — только таблицы (ТЗ 6.11, ADR-0007).
-- Валюты и курсы — общие справочники (курсы Нацбанка, ЕЦБ), не данные магазина: без tenant_id и RLS.
CREATE TABLE currencies (
    code         char(3) PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
    minor_units  smallint NOT NULL CHECK (minor_units BETWEEN 0 AND 4)
);
INSERT INTO currencies (code, minor_units) VALUES ('KZT', 2);

CREATE TABLE fx_rates (
    rate_date  date NOT NULL,
    currency   char(3) NOT NULL REFERENCES currencies ON DELETE RESTRICT,
    rate       numeric(18,8) NOT NULL CHECK (rate > 0),
    source     text NOT NULL,
    PRIMARY KEY (rate_date, currency, source)
);
REVOKE INSERT, UPDATE, DELETE ON currencies, fx_rates FROM retail_app;
