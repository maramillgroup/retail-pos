DROP FUNCTION app_match(text, text, text);
DROP FUNCTION app_code_has(text, text);
DROP FUNCTION app_has(text, text);
DROP FUNCTION app_layout(text);
DROP FUNCTION app_code(text);
CREATE OR REPLACE FUNCTION app_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'aceopkmtxbh', 'асеоркмтхвн')
$$;
