-- Размер, который черновик добавил к товару из базы (загрузка из Excel), — черновой, как черновой товар
-- (замечание 229 к b1.8): удаление черновика убирает его вместе со штрихкодом, проведение делает действующим.
ALTER TABLE skus ADD COLUMN draft_doc_id uuid;
CREATE INDEX skus_draft_doc ON skus (draft_doc_id) WHERE draft_doc_id IS NOT NULL;
