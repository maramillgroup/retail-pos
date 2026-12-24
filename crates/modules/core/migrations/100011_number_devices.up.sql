-- Номер компьютерам, у которых его нет (замечание 483): база ПК создана из копии сервера, где номеров ещё не было.
-- Правило то же, что в 100009, — порядок регистрации. Компьютеры с сервера не удаляются, и копия содержит их все,
-- поэтому обновлённый сервер выдаёт те же номера.
CREATE FUNCTION number_devices() RETURNS void LANGUAGE sql AS $$
    UPDATE devices d SET number = x.n
    FROM (SELECT id, row_number() OVER (PARTITION BY store_id ORDER BY created_at, id) AS n FROM devices) x
    WHERE x.id = d.id AND d.number = 0
$$;
SELECT number_devices();
