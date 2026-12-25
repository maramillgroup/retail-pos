CREATE OR REPLACE FUNCTION app_layout(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'йцукенгшщзфывапролдячсмить', 'qwertyuiopasdfghjklzxcvbnm')
$$;
CREATE OR REPLACE FUNCTION app_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT translate(lower(t), 'aceopkmtxbhё', 'асеоркмтхвне')
$$;
DROP FUNCTION app_lower(text);
