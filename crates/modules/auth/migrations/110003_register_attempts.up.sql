-- Регистрация компьютера по e-mail и паролю владельца — лимит попыток (замечание 223 к b1.8): после 5 неверных
-- попыток на один e-mail — пауза 15 минут. Ключ — SHA-256 e-mail в нижнем регистре: сам адрес не хранится, и
-- запись заводится для любого адреса — есть ли такой владелец, по ней не узнать. Магазина у записи нет (до входа
-- он неизвестен), поэтому без tenant_id и RLS.
CREATE TABLE register_attempts (
    email_key     text PRIMARY KEY,
    failed        smallint NOT NULL DEFAULT 0,
    locked_until  timestamptz,
    updated_at    timestamptz NOT NULL DEFAULT now()
);
