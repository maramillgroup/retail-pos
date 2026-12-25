DROP TRIGGER factory_article ON products;
DROP FUNCTION products_factory_article();
UPDATE products SET attributes = attributes || jsonb_build_array(jsonb_build_object('name', 'Заводской артикул', 'value', factory_article))
 WHERE factory_article IS NOT NULL;
DROP INDEX products_article_no;
ALTER TABLE products DROP COLUMN factory_article;
