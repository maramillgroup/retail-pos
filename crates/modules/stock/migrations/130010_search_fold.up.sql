-- Поиск в списках документов без различия похожих русских и латинских букв (замечание 25 к b1.2).
CREATE OR REPLACE FUNCTION stock_list_match(
    p_store uuid, p_type text, p_from date, p_to date, p_status text, p_supplier uuid, p_labels boolean,
    p_source text, p_author uuid, p_reason uuid, p_pattern text, p_number integer, p_photos boolean
) RETURNS TABLE (id uuid) LANGUAGE sql STABLE AS $$
    SELECT d.id
    FROM documents d
    LEFT JOIN suppliers s ON s.id = d.supplier_id
    WHERE d.store_id = p_store AND d.doc_type = p_type
      AND (p_from IS NULL OR d.doc_date >= p_from)
      AND (p_to IS NULL OR d.doc_date <= p_to)
      AND (p_status IS NULL OR d.status = p_status)
      AND (p_supplier IS NULL OR d.supplier_id = p_supplier
           -- Проведённое списание: партии, из которых списано.
           OR EXISTS (SELECT 1 FROM stock_moves m
                      JOIN batches b ON b.id = m.batch_id
                      JOIN documents r ON r.id = b.receipt_doc_id
                      WHERE m.source_id = d.id AND r.supplier_id = p_supplier)
           -- Черновик: партия, из которой спишется (старейшая с остатком).
           OR (d.status = 'draft' AND EXISTS (
                      SELECT 1 FROM document_lines l
                      CROSS JOIN LATERAL (SELECT b.receipt_doc_id FROM batches b
                                          WHERE b.sku_id = l.sku_id AND b.store_id = d.store_id AND b.qty_left > 0
                                          ORDER BY b.received_at, b.seq LIMIT 1) bb
                      JOIN documents r ON r.id = bb.receipt_doc_id
                      WHERE l.document_id = d.id AND r.supplier_id = p_supplier))
           -- Переоценка: у кого закуплены партии её товаров (ADR-0021 п. 3).
           OR (d.doc_type = 'revalue' AND EXISTS (
                      SELECT 1 FROM document_lines l
                      JOIN batches b ON b.sku_id = l.sku_id AND b.store_id = d.store_id
                      JOIN documents r ON r.id = b.receipt_doc_id
                      WHERE l.document_id = d.id AND r.supplier_id = p_supplier)))
      AND (p_labels IS NULL OR (d.labels_printed_at IS NOT NULL) = p_labels)
      AND (p_source IS NULL OR d.source = p_source)
      AND (p_author IS NULL OR d.created_by = p_author)
      AND (p_reason IS NULL OR d.reason_id = p_reason
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND l.reason_id = p_reason))
      AND (p_photos IS NULL
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND cardinality(l.photo_file_ids) > 0) = p_photos)
      AND (p_pattern IS NULL
           OR d.number = p_number
           OR app_fold(s.name) LIKE app_fold(p_pattern)
           OR app_fold(d.comment) LIKE app_fold(p_pattern)
           OR EXISTS (SELECT 1 FROM reasons r WHERE r.id = d.reason_id AND app_fold(r.name) LIKE app_fold(p_pattern))
           OR EXISTS (SELECT 1 FROM document_lines l
                      JOIN skus k ON k.id = l.sku_id
                      JOIN products p ON p.id = k.product_id
                      LEFT JOIN reasons r ON r.id = l.reason_id
                      WHERE l.document_id = d.id
                        AND (app_fold(p.name) LIKE app_fold(p_pattern) OR app_fold(p.article) LIKE app_fold(p_pattern) OR app_fold(r.name) LIKE app_fold(p_pattern)
                             OR app_fold(l.comment) LIKE app_fold(p_pattern))))
$$;
