DELETE FROM documents WHERE number IS NULL;
ALTER TABLE documents DROP CONSTRAINT documents_number_posted;
ALTER TABLE documents ALTER COLUMN number SET NOT NULL;
