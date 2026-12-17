-- Номер документа выдаётся при первом сохранении с товаром (замечание 34 к b1.2): до этого — «Новый приход» без номера,
-- и пустой черновик номер не тратит.
ALTER TABLE documents ALTER COLUMN number DROP NOT NULL;
ALTER TABLE documents ADD CONSTRAINT documents_number_posted CHECK (number IS NOT NULL OR posted_at IS NULL);
