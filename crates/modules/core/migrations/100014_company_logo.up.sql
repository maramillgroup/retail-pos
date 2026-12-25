-- Логотип и запуск программы магазина (ADR-0089): `logo_file_id` — кадр в круге, готовая картинка; исходник и кадр нужны,
-- чтобы поправить логотип без повторной загрузки файла. Анимация и шрифт названия — коды, проверяет сервер.
ALTER TABLE stores
    ADD COLUMN logo_source_id uuid,
    ADD COLUMN logo_crop jsonb,
    ADD COLUMN start_animation text NOT NULL DEFAULT 'flash',
    ADD COLUMN name_font text NOT NULL DEFAULT 'inter';
