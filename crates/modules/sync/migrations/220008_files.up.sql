-- ПК: содержимое файлов (фото), которое уже есть и здесь, и на сервере учёта; `retry_at` — когда попробовать снова.
CREATE TABLE sync_files (
    id       uuid PRIMARY KEY,
    done     boolean NOT NULL,
    retry_at timestamptz NOT NULL DEFAULT now()
);
