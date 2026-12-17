-- Поиск без различия похожих русских и латинских букв (замечание 25 к b1.2): «А/A, С/C, Е/E, О/O, Р/P, К/K, М/M,
-- Т/T, Х/X, В/B, Н/H» считаются одной буквой. Сравнивать: app_fold(текст) LIKE app_fold(шаблон).
CREATE FUNCTION app_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'aceopkmtxbh', 'асеоркмтхвн')
$$;
GRANT EXECUTE ON FUNCTION app_fold(text) TO retail_app;
