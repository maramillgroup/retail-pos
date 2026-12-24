-- ПК: сервер учёта старше программы — данные ему не отправляются, пока его не обновят (483а).
ALTER TABLE sync_state ADD COLUMN server_old boolean NOT NULL DEFAULT false;
