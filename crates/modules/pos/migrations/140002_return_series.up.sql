-- Возврат — своя серия номеров («№ 2‑В», замечание 276 к b1.9): номер уникален в магазине для вида чека.
ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_store_id_number_key;
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_store_kind_number_key UNIQUE (store_id, kind, number);
ALTER TABLE pos_counters DROP CONSTRAINT pos_counters_kind_check;
ALTER TABLE pos_counters ADD CONSTRAINT pos_counters_kind_check CHECK (kind IN ('shift', 'check', 'return'));
-- Возвраты, уже получившие номер из общей серии, остаются со своим номером; новая серия начинается после них.
INSERT INTO pos_counters (tenant_id, store_id, kind, last)
SELECT tenant_id, store_id, 'return', max(number) FROM pos_checks WHERE kind = 'return' AND number IS NOT NULL
GROUP BY tenant_id, store_id
ON CONFLICT (store_id, kind) DO NOTHING;
