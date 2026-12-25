DROP FUNCTION app_match(text, text, text, text);
CREATE OR REPLACE FUNCTION app_code(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT regexp_replace(app_fold(coalesce(t, '')), '[-[:space:]./\\]', '', 'g')
$$;
