-- Модуль sales (ТЗ §6.6; ADR-0066): покупатели и их согласия. Покупатель появляется только на сервере — со страницы
-- регистрации; компьютеры магазина меняют карточку и получают её обменом.
CREATE TABLE customers (
    id                         uuid PRIMARY KEY,
    tenant_id                  uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    phone                      text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
    last_name                  text CHECK (char_length(last_name) BETWEEN 1 AND 60),
    first_name                 text CHECK (char_length(first_name) BETWEEN 1 AND 60),
    birth_date                 date,
    sizes                      jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sizes) = 'object'),
    preferences                text CHECK (char_length(preferences) <= 500),
    registered_at              timestamptz NOT NULL,
    source                     text NOT NULL CHECK (source IN ('qr', 'link')),
    last_birthday_discount_at  date,
    anonymized_at              timestamptz,
    created_at                 timestamptz NOT NULL DEFAULT now(),
    updated_at                 timestamptz NOT NULL DEFAULT now(),
    updated_by                 uuid,
    version                    integer NOT NULL DEFAULT 1,
    -- Данные есть у действующего покупателя и полностью стёрты у обезличенного (ТЗ §4.4).
    CONSTRAINT customers_erased CHECK (
        CASE WHEN anonymized_at IS NULL THEN phone IS NOT NULL AND first_name IS NOT NULL
             ELSE phone IS NULL AND first_name IS NULL AND last_name IS NULL AND birth_date IS NULL
                  AND preferences IS NULL AND sizes = '{}' END)
);
-- Один телефон — один покупатель; после удаления данных тот же номер можно зарегистрировать снова.
CREATE UNIQUE INDEX customers_phone ON customers (tenant_id, phone);
CREATE INDEX customers_registered ON customers (tenant_id, registered_at DESC);

-- Согласия: только добавляются, действует последняя запись вида.
CREATE TABLE customer_consents (
    id             uuid PRIMARY KEY,
    tenant_id      uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    customer_id    uuid NOT NULL REFERENCES customers ON DELETE RESTRICT,
    kind           text NOT NULL CHECK (kind IN ('pd_processing', 'marketing')),
    granted        boolean NOT NULL,
    at             timestamptz NOT NULL,
    rules_version  text NOT NULL CHECK (char_length(rules_version) BETWEEN 1 AND 40),
    ip             inet,
    user_agent     text CHECK (char_length(user_agent) <= 400)
);
CREATE INDEX customer_consents_customer ON customer_consents (customer_id, kind, at DESC);

-- Стёртые данные не возвращаются: правка карточки, пришедшая с другого компьютера позже удаления, не действует.
CREATE FUNCTION customers_keep_erased() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.anonymized_at IS NOT NULL THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER customers_keep_erased BEFORE UPDATE ON customers
    FOR EACH ROW EXECUTE FUNCTION customers_keep_erased();

-- Согласия у роли сервера только добавляются; адрес и браузер из них стираются вместе с данными покупателя.
REVOKE UPDATE, DELETE ON customer_consents FROM retail_app;
CREATE FUNCTION customers_erase_consents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE customer_consents SET ip = NULL, user_agent = NULL WHERE customer_id = NEW.id;
    RETURN NULL;
END;
$$;
CREATE TRIGGER customers_erase_consents AFTER UPDATE ON customers
    FOR EACH ROW WHEN (NEW.anonymized_at IS NOT NULL) EXECUTE FUNCTION customers_erase_consents();

-- Магазин по коду из адреса страницы регистрации. Код считается из номера магазина и на всех компьютерах одинаков;
-- до регистрации магазин неизвестен, поэтому функция идёт мимо RLS и отдаёт только номер магазина.
CREATE FUNCTION sales_signup_code(tenant uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT left(md5('signup:' || tenant::text), 12)
$$;
CREATE FUNCTION sales_signup_tenant(code text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT id FROM tenants WHERE sales_signup_code(id) = code
$$;
GRANT EXECUTE ON FUNCTION sales_signup_code(uuid), sales_signup_tenant(text) TO retail_app;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['customers', 'customer_consents'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
    END LOOP;
END $$;
