-- Набранное начало номера (замечание 842): «5» — это и чек 5 любого компьютера («2‑5», «2‑51»), и чеки компьютера 5
-- («5‑1»); «5‑» — все чеки компьютера 5.
CREATE OR REPLACE FUNCTION number_starts(n integer, asked integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN asked < 1000000 THEN (n % 1000000)::text LIKE asked::text || '%'
                                  OR (n >= 1000000 AND (n / 1000000)::text LIKE asked::text || '%')
        ELSE n / 1000000 = asked / 1000000
             AND (asked % 1000000 = 0 OR (n % 1000000)::text LIKE (asked % 1000000)::text || '%')
    END
$$;
