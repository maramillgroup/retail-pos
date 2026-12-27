-- Фильтры списка документов: несколько значений сразу (ADR-0101). Пустой список — без фильтра.
DROP FUNCTION stock_list_match(uuid, text, date, date, text, uuid, boolean, text, uuid, uuid, text, integer, boolean);
CREATE FUNCTION stock_list_match(
    p_store uuid, p_type text, p_from date, p_to date, p_status text[], p_supplier uuid[], p_labels boolean,
    p_source text[], p_author uuid[], p_reason uuid[], p_pattern text, p_number integer, p_photos boolean
) RETURNS TABLE (id uuid) LANGUAGE sql STABLE AS $$
    SELECT d.id
    FROM documents d
    LEFT JOIN suppliers s ON s.id = d.supplier_id
    WHERE d.store_id = p_store AND d.doc_type = p_type
      AND (p_from IS NULL OR d.doc_date >= p_from)
      AND (p_to IS NULL OR d.doc_date <= p_to)
      AND (cardinality(p_status) = 0 OR d.status = ANY(p_status))
      AND (cardinality(p_supplier) = 0 OR d.supplier_id = ANY(p_supplier)
           -- Проведённое списание: партии, из которых списано.
           OR EXISTS (SELECT 1 FROM stock_moves m
                      JOIN batches b ON b.id = m.batch_id
                      JOIN documents r ON r.id = b.receipt_doc_id
                      WHERE m.source_id = d.id AND r.supplier_id = ANY(p_supplier))
           -- Черновик: партия, из которой спишется (старейшая с остатком).
           OR (d.status = 'draft' AND EXISTS (
                      SELECT 1 FROM document_lines l
                      CROSS JOIN LATERAL (SELECT b.receipt_doc_id FROM batches b
                                          WHERE b.sku_id = l.sku_id AND b.store_id = d.store_id AND b.qty_left > 0
                                          ORDER BY b.received_at, b.seq LIMIT 1) bb
                      JOIN documents r ON r.id = bb.receipt_doc_id
                      WHERE l.document_id = d.id AND r.supplier_id = ANY(p_supplier)))
           -- Переоценка: у кого закуплены партии её товаров (ADR-0021 п. 3).
           OR (d.doc_type = 'revalue' AND EXISTS (
                      SELECT 1 FROM document_lines l
                      JOIN batches b ON b.sku_id = l.sku_id AND b.store_id = d.store_id
                      JOIN documents r ON r.id = b.receipt_doc_id
                      WHERE l.document_id = d.id AND r.supplier_id = ANY(p_supplier))))
      AND (p_labels IS NULL OR (d.labels_printed_at IS NOT NULL) = p_labels)
      AND (cardinality(p_source) = 0 OR d.source = ANY(p_source))
      AND (cardinality(p_author) = 0 OR d.created_by = ANY(p_author))
      AND (cardinality(p_reason) = 0 OR d.reason_id = ANY(p_reason)
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND l.reason_id = ANY(p_reason)))
      AND (p_photos IS NULL
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND cardinality(l.photo_file_ids) > 0) = p_photos)
      AND (p_pattern IS NULL
           OR (p_number IS NOT NULL AND number_is(d.number, p_number))
           OR (NOT (p_number IS NOT NULL AND EXISTS (
                        SELECT 1 FROM documents x WHERE x.store_id = p_store AND x.doc_type = p_type AND number_is(x.number, p_number)
                          AND (p_from IS NULL OR x.doc_date >= p_from) AND (p_to IS NULL OR x.doc_date <= p_to)))
               AND NOT EXISTS (
                   SELECT 1 FROM regexp_split_to_table(btrim(p_pattern), '[[:space:]]+') w
                   WHERE w <> '' AND NOT (
                         app_has(s.name, w)
                      OR app_has(d.comment, w)
                      OR EXISTS (SELECT 1 FROM reasons r WHERE r.id = d.reason_id AND app_has(r.name, w))
                      OR EXISTS (SELECT 1 FROM document_lines l
                                 JOIN skus k ON k.id = l.sku_id
                                 JOIN products p ON p.id = k.product_id
                                 LEFT JOIN reasons r ON r.id = l.reason_id
                                 WHERE l.document_id = d.id
                                   AND (app_has(p.name, w) OR app_code_has(p.article, w) OR app_code_has(p.factory_article, w) OR app_has(r.name, w)
                                        OR app_has(l.comment, w)))))))
$$;
GRANT EXECUTE ON FUNCTION stock_list_match(uuid, text, date, date, text[], uuid[], boolean, text[], uuid[], uuid[], text, integer, boolean) TO retail_app;
