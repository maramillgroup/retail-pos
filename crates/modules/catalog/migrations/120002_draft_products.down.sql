DROP INDEX IF EXISTS products_draft_doc;
ALTER TABLE products DROP COLUMN IF EXISTS draft_doc_id;
