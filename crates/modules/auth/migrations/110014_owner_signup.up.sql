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
