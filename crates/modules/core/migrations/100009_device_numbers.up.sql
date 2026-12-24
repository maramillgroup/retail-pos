-- Номер компьютера в магазине (вопрос 127, ADR-0063): он стоит в номерах чеков, смен и документов этого компьютера
-- («№ 2‑48»). Прежним компьютерам — по порядку регистрации: на самом компьютере, где видны не все, выходит то же.
ALTER TABLE devices ADD COLUMN number integer NOT NULL DEFAULT 0;
UPDATE devices d SET number = x.n
FROM (SELECT id, row_number() OVER (PARTITION BY store_id ORDER BY created_at, id) AS n FROM devices) x
WHERE x.id = d.id;
CREATE UNIQUE INDEX devices_number ON devices (store_id, number) WHERE number > 0;

-- Номер в базе — одно целое: номер компьютера × 1 000 000 + счёт (`contracts::numbering`).
-- «48» — номер 48 любого компьютера, «2‑48» — только второго.
CREATE FUNCTION number_is(n integer, asked integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT n = asked OR (asked < 1000000 AND n % 1000000 = asked)
$$;
-- Набранное начало номера: «41» — 41, 410, 418 любого компьютера; «2‑41» — только второго.
CREATE FUNCTION number_starts(n integer, asked integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT (asked < 1000000 OR n / 1000000 = asked / 1000000)
           AND (n % 1000000)::text LIKE (asked % 1000000)::text || '%'
$$;
