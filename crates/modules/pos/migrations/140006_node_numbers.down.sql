DELETE FROM pos_counters WHERE node <> 0;
ALTER TABLE pos_counters DROP CONSTRAINT pos_counters_pkey;
ALTER TABLE pos_counters ADD PRIMARY KEY (store_id, kind);
ALTER TABLE pos_counters DROP COLUMN node;
