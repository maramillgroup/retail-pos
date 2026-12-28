-- Создание магазина владельцем и восстановление пароля (ADR-0110). Магазина у записей нет: их делают до входа, поэтому
-- без tenant_id и RLS.

-- Код из письма: действует один раз и недолго. Ключ — SHA-256 e-mail в нижнем регистре, сам адрес и код не хранятся.
CREATE TABLE email_codes (
    email_key    text NOT NULL,
    purpose      text NOT NULL CHECK (purpose IN ('signup', 'password')),
    code_hash    text NOT NULL,
    failed       smallint NOT NULL DEFAULT 0,
    sent         smallint NOT NULL DEFAULT 1,
    first_at     timestamptz NOT NULL DEFAULT now(),
    sent_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (email_key, purpose)
);

-- Сколько раз обращались с одного адреса в интернете и всего. Хранится сутки.
CREATE TABLE owner_requests (
    kind  text NOT NULL,
    ip    inet NOT NULL,
    at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_requests_kind ON owner_requests (kind, at);

-- У владельца может быть несколько магазинов с одним e-mail и паролем. Внутри магазина e-mail по-прежнему один; что
-- пароль у всех его магазинов общий, следит `services::owner`.
DROP INDEX users_email;
CREATE INDEX users_email ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX users_email_tenant ON users (tenant_id, lower(email)) WHERE email IS NOT NULL;

-- Все магазины владельца, первый созданный — первым.
CREATE OR REPLACE FUNCTION auth_owner_lookup(p_email text)
RETURNS TABLE (tenant_id uuid, user_id uuid, password_hash text, access_closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT u.tenant_id, u.id, u.password_hash, u.access_closed_at
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE lower(u.email) = lower(p_email) AND r.code = 'owner'
    ORDER BY u.created_at, u.id
$$;
