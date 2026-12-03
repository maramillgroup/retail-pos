-- Черновой товар (ТЗ 9.4, решение заказчика 03.12.2026): товар, созданный в черновике прихода, не участвует
-- в поиске, продаже и отчётах до проведения этого прихода; удалили черновик — товар удаляется вместе с ним.
-- Ссылка на документ без внешнего ключа: documents принадлежит модулю stock, который зависит от catalog.
ALTER TABLE products ADD COLUMN draft_doc_id uuid;
CREATE INDEX products_draft_doc ON products (draft_doc_id) WHERE draft_doc_id IS NOT NULL;
