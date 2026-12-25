-- Маленькие и большие буквы — одна буква при любой локали базы (замечание 522 к b1.17). База сервера ПК на Mac
-- создаётся без языковых настроек системы (локаль «C»): там lower() меняет только латинские буквы, и «туфли» не
-- находило «Туфли». Локаль готовой базы не сменить без её пересоздания, поэтому регистр приводит эта функция.
-- Сравнивать текст без учёта регистра только через app_lower / app_fold / app_match: lower() и ILIKE зависят от локали.
--
-- Где lower() базы знает кириллицу, работает он (условие вычисляется один раз, при разборе запроса); иначе — замена
-- по списку: русские, казахские и буквы соседних языков.
CREATE FUNCTION app_lower(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN lower('ТӘ') = 'тә' THEN lower(t)
                ELSE translate(lower(t), 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЁӘҒҚҢӨҰҮҺІЇЄҐЎ',
                                         'абвгдежзийклмнопрстуфхцчшщъыьэюяёәғқңөұүһіїєґў') END
$$;
GRANT EXECUTE ON FUNCTION app_lower(text) TO retail_app;

CREATE OR REPLACE FUNCTION app_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(app_lower(t), 'aceopkmtxbhё', 'асеоркмтхвне')
$$;

CREATE OR REPLACE FUNCTION app_layout(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(app_lower(t), 'йцукенгшщзфывапролдячсмить', 'qwertyuiopasdfghjklzxcvbnm')
$$;
