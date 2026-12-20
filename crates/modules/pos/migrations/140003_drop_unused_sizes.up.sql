-- Пустые размеры без единого движения (ADR-0040 п. 3, замечание 229 к b1.8): остались от черновиков, удалённых до
-- того, как удаление стало убирать созданные ими размеры. Удаляется размер, у которого нет движений, партий, строк
-- документов и чеков и который не черновой; у товара остаётся хотя бы один размер. Каждое удаление — в журнал действий.
-- Лежит в модуле pos: применяется последним, когда есть все таблицы, где размер может встречаться.
CREATE TEMP TABLE unused_sizes ON COMMIT DROP AS
SELECT k.id, k.tenant_id, k.product_id, v.label
FROM skus k
LEFT JOIN size_values v ON v.id = k.size_value_id
JOIN products p ON p.id = k.product_id AND p.draft_doc_id IS NULL
WHERE k.draft_doc_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.sku_id = k.id)
  AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.sku_id = k.id)
  AND NOT EXISTS (SELECT 1 FROM stock_balances sb WHERE sb.sku_id = k.id)
  AND NOT EXISTS (SELECT 1 FROM document_lines l WHERE l.sku_id = k.id)
  AND NOT EXISTS (SELECT 1 FROM pos_check_lines pl WHERE pl.sku_id = k.id)
  AND EXISTS (SELECT 1 FROM stock_moves m JOIN skus k2 ON k2.id = m.sku_id WHERE k2.product_id = k.product_id AND k2.id <> k.id);

INSERT INTO audit_log (id, tenant_id, entity, entity_id, action, confirmed_by, diff, comment)
SELECT gen_random_uuid(), tenant_id, 'products', product_id, 'update', 'none',
       jsonb_build_object('removed_sku_id', id, 'size', label),
       'Пустой размер без движений убран миграцией (ADR-0040 п. 3)'
FROM unused_sizes;

DELETE FROM barcodes WHERE sku_id IN (SELECT id FROM unused_sizes);
DELETE FROM skus WHERE id IN (SELECT id FROM unused_sizes);
