-- Заводской артикул (ADR-0083): отдельное поле, может повторяться и быть пустым; «Артикул» остаётся единственным.
ALTER TABLE products ADD COLUMN factory_article text CHECK (char_length(factory_article) BETWEEN 1 AND 100);

-- Последний свой номер: «7354», «2-7355» (номер компьютера и счёт); «5823-2» — вид товара 5823, а не номер 2.
CREATE INDEX products_article_no ON products (tenant_id, (substring(article FROM '[0-9]{1,6}$')::integer))
    WHERE article ~ '^([0-9]{1,3}-)?[0-9]{1,6}$';

-- Характеристика «Заводской артикул» — это поле. Триггер, а не разовый перенос: такую характеристику пришлёт и
-- компьютер прежней версии, и восстановленная копия. Поле уже заполнено другим значением — остаются оба.
CREATE FUNCTION products_factory_article() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v text;
BEGIN
    IF jsonb_typeof(NEW.attributes) IS DISTINCT FROM 'array' OR NEW.attributes = '[]' THEN
        RETURN NEW;
    END IF;
    SELECT btrim(x.a ->> 'value') INTO v
      FROM jsonb_array_elements(NEW.attributes) WITH ORDINALITY x(a, n)
     WHERE lower(btrim(x.a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы') AND btrim(x.a ->> 'value') <> ''
     ORDER BY x.n LIMIT 1;
    IF v IS NULL OR char_length(v) > 100 OR NEW.factory_article <> v THEN
        RETURN NEW;
    END IF;
    NEW.factory_article := v;
    NEW.attributes := (
        SELECT coalesce(jsonb_agg(x.a ORDER BY x.n), '[]')
          FROM jsonb_array_elements(NEW.attributes) WITH ORDINALITY x(a, n)
         WHERE NOT (lower(btrim(x.a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы') AND btrim(x.a ->> 'value') = v));
    RETURN NEW;
END;
$$;
CREATE TRIGGER factory_article BEFORE INSERT OR UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION products_factory_article();

UPDATE products SET attributes = attributes
 WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof(attributes) WHEN 'array' THEN attributes ELSE '[]' END) a
                WHERE lower(btrim(a ->> 'name')) IN ('заводской артикул', 'зауыт артикулы'));
