-- Страница регистрации: не больше 5 анкет с одного адреса в час (ТЗ §9.3). Адрес хранится час. Магазина у записи нет
-- (страница открыта без входа), поэтому без tenant_id и RLS.
CREATE TABLE signup_attempts (
    ip          inet NOT NULL,
    at          timestamptz NOT NULL DEFAULT now(),
    registered  boolean NOT NULL
);
CREATE INDEX signup_attempts_ip ON signup_attempts (ip, at);

CREATE INDEX pos_checks_customer ON pos_checks (customer_id) WHERE customer_id IS NOT NULL;

-- Покупатели, чей срок хранения вышел: столько месяцев после последней покупки, а без покупок — после регистрации.
-- Срок — в настройках магазина; не задан — данные хранятся, пока покупатель не попросит удалить. Идёт мимо RLS:
-- сервер проверяет все магазины сразу и получает только номера.
CREATE FUNCTION sales_expired_customers() RETURNS TABLE (tenant_id uuid, customer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT c.tenant_id, c.id
    FROM customers c
    JOIN settings s ON s.tenant_id = c.tenant_id AND s.key = 'customers'
    WHERE c.anonymized_at IS NULL
      AND greatest(c.registered_at,
                   (SELECT max(k.at) FROM pos_checks k
                    WHERE k.customer_id = c.id AND k.kind = 'sale' AND k.status <> 'held'))
          < now() - make_interval(months => (s.value ->> 'retention_months')::int)
$$;
GRANT EXECUTE ON FUNCTION sales_expired_customers() TO retail_app;
