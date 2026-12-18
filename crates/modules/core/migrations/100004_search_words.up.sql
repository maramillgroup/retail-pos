-- Поиск по словам (замечания 111–113 к b1.6): каждое слово ищется отдельно, найдены все — строка подходит;
-- «е» и «ё» — одна буква; в артикуле не важны дефисы, пробелы, точки и косые; артикул, набранный в русской
-- раскладке («в-201»), находит «D-201».
CREATE OR REPLACE FUNCTION app_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'aceopkmtxbhё', 'асеоркмтхвне')
$$;

-- Код для сравнения артикулов: без дефисов, пробелов, точек и косых.
CREATE FUNCTION app_code(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT regexp_replace(app_fold(coalesce(t, '')), '[-[:space:]./\\]', '', 'g')
$$;

-- Русская раскладка → латинская по клавишам: «в-201» → «d-201».
CREATE FUNCTION app_layout(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'йцукенгшщзфывапролдячсмить', 'qwertyuiopasdfghjklzxcvbnm')
$$;

-- Слово есть в тексте (без регистра, похожих букв и «ё»).
CREATE FUNCTION app_has(hay text, w text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT strpos(app_fold(coalesce(hay, '')), app_fold(w)) > 0
$$;

-- Слово есть в артикуле: как набрано или в другой раскладке, без разделителей.
CREATE FUNCTION app_code_has(article text, w text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT app_code(w) <> ''
       AND (strpos(app_code(article), app_code(w)) > 0 OR strpos(app_code(article), app_code(app_layout(w))) > 0)
$$;

-- Все слова запроса найдены в тексте или в артикуле.
CREATE FUNCTION app_match(hay text, article text, q text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM regexp_split_to_table(btrim(coalesce(q, '')), '[[:space:]]+') w
        WHERE w <> '' AND NOT (app_has(hay, w) OR app_code_has(article, w))
    )
$$;

GRANT EXECUTE ON FUNCTION app_code(text), app_layout(text), app_has(text, text), app_code_has(text, text), app_match(text, text, text) TO retail_app;
