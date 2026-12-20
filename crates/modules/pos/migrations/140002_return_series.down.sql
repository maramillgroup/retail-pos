DELETE FROM pos_counters WHERE kind = 'return';
ALTER TABLE pos_counters DROP CONSTRAINT pos_counters_kind_check;
ALTER TABLE pos_counters ADD CONSTRAINT pos_counters_kind_check CHECK (kind IN ('shift', 'check'));
ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_store_kind_number_key;
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_store_id_number_key UNIQUE (store_id, number);
