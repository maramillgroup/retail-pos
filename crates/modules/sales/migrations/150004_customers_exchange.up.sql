-- Покупатели на нескольких компьютерах (ADR-0063, ADR-0066).
-- Один номер телефона двум покупателям могли дать два компьютера без связи: обмен такую правку принимает, иначе она
-- навсегда осталась бы на своём компьютере. При связи занятый номер не даёт записать сервер (sales::customers::repo).
DROP INDEX customers_phone;
CREATE INDEX customers_phone ON customers (tenant_id, phone);

-- Удаление действует, даже если на другом компьютере карточку правили позже: обмен соединяет правки по полям и оставил бы
-- в стёртой записи более поздний телефон или имя. Стёртую запись меняет только стёртая же (номер версии с сервера), данные
-- в неё не возвращаются.
CREATE OR REPLACE FUNCTION customers_keep_erased() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.anonymized_at IS NOT NULL AND NEW.anonymized_at IS NULL THEN
        RETURN NULL;
    END IF;
    IF NEW.anonymized_at IS NOT NULL THEN
        NEW.phone := NULL;
        NEW.first_name := NULL;
        NEW.last_name := NULL;
        NEW.birth_date := NULL;
        NEW.sizes := '{}';
        NEW.preferences := NULL;
        NEW.city := NULL;
        NEW.email := NULL;
    END IF;
    RETURN NEW;
END;
$$;
