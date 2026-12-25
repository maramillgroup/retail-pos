-- Характеристика «Заводской артикул» с большой буквы не узнавалась в базе с локалью «C» (Mac): lower() там не знает
-- русских букв (замечание 522 к b1.17). Регистр приводит app_lower.
CREATE OR REPLACE FUNCTION products_factory_article() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v text;
BEGIN
    IF jsonb_typeof(NEW.attributes) IS DISTINCT FROM 'array' OR NEW.attributes = '[]' THEN
        RETURN NEW;
    END IF;
    SELECT btrim(x.a ->> 'value') INTO v
      FROM jsonb_array_elements(NEW.attributes) WITH ORDINALITY x(a, n)
     WHERE app_lower(btrim(x.a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы') AND btrim(x.a ->> 'value') <> ''
     ORDER BY x.n LIMIT 1;
    IF v IS NULL OR char_length(v) > 100 OR NEW.factory_article <> v THEN
        RETURN NEW;
    END IF;
    NEW.factory_article := v;
    NEW.attributes := (
        SELECT coalesce(jsonb_agg(x.a ORDER BY x.n), '[]')
          FROM jsonb_array_elements(NEW.attributes) WITH ORDINALITY x(a, n)
         WHERE NOT (app_lower(btrim(x.a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы') AND btrim(x.a ->> 'value') = v));
    RETURN NEW;
END;
$$;

UPDATE products SET attributes = attributes
 WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof(attributes) WHEN 'array' THEN attributes ELSE '[]' END) a
                WHERE app_lower(btrim(a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы'));
