-- Сборка программы для компьютеров, которую предлагает сервер учёта (ADR-0105): версия, файлы и подписи — от сборки
-- установщиков. Одна запись на сервер, данных магазинов в ней нет. Меняется командой `desktop-release`.
CREATE TABLE desktop_release (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    manifest jsonb NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now()
);
