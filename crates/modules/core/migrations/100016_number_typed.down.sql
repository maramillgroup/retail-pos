CREATE OR REPLACE FUNCTION number_starts(n integer, asked integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT (asked < 1000000 OR n / 1000000 = asked / 1000000)
           AND (n % 1000000)::text LIKE (asked % 1000000)::text || '%'
$$;
