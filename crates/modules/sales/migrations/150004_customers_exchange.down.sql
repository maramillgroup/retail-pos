CREATE OR REPLACE FUNCTION customers_keep_erased() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.anonymized_at IS NOT NULL THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
DROP INDEX customers_phone;
CREATE UNIQUE INDEX customers_phone ON customers (tenant_id, phone);
