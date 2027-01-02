-- Длинный список товаров для проверки «Печать и файлы на macOS» (ADR-0148): 150 выдуманных копий демо-товара.
-- Только для базы этой проверки: документов и остатков у копий нет.
\set ON_ERROR_STOP on
INSERT INTO products
SELECT (jsonb_populate_record(p, jsonb_build_object(
         'id', gen_random_uuid(),
         'article', 'LONG-' || lpad(n::text, 3, '0'),
         'name', 'Товар для длинного списка ' || n))).*
FROM products p, generate_series(1, 150) n
WHERE p.id = (SELECT id FROM products ORDER BY id LIMIT 1);
