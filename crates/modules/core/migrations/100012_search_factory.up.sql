-- Поиск и по заводскому артикулу (ADR-0083): те же правила, что у артикула, — без разделителей и в русской раскладке.
CREATE FUNCTION app_match(hay text, article text, factory text, q text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM regexp_split_to_table(btrim(coalesce(q, '')), '[[:space:]]+') w
        WHERE w <> '' AND NOT (app_has(hay, w) OR app_code_has(article, w) OR app_code_has(factory, w))
    )
$$;
GRANT EXECUTE ON FUNCTION app_match(text, text, text, text) TO retail_app;

-- Скобки — такой же разделитель, как дефис: заводские артикулы часто с ними.
CREATE OR REPLACE FUNCTION app_code(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT regexp_replace(app_fold(coalesce(t, '')), '[-[:space:]./\\()]', '', 'g')
$$;
