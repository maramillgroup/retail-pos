-- У каждого компьютера свой счёт чеков, возвратов и смен (вопрос 127, ADR-0063); прежний счёт — node = 0.
ALTER TABLE pos_counters ADD COLUMN node integer NOT NULL DEFAULT 0;
ALTER TABLE pos_counters DROP CONSTRAINT pos_counters_pkey;
ALTER TABLE pos_counters ADD PRIMARY KEY (store_id, kind, node);
