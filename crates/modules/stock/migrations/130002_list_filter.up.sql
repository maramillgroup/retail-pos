-- Отбор документов списка по фильтрам «воронки» (ТЗ 9.4): один отбор для строк, итогов и количеств.
-- Выполняется с правами вызывающего — изоляция магазинов (RLS) действует.
CREATE FUNCTION stock_list_match(
    p_store uuid, p_type text, p_from date, p_to date, p_status text, p_supplier uuid, p_labels boolean,
    p_source text, p_author uuid, p_reason uuid, p_pattern text, p_number integer, p_photo boolean
) RETURNS TABLE (id uuid) LANGUAGE sql STABLE AS $$
    SELECT d.id
    FROM documents d
    LEFT JOIN suppliers s ON s.id = d.supplier_id
    WHERE d.store_id = p_store AND d.doc_type = p_type
      AND (p_from IS NULL OR d.doc_date >= p_from)
      AND (p_to IS NULL OR d.doc_date <= p_to)
      AND (p_status IS NULL OR d.status = p_status)
      AND (p_supplier IS NULL OR d.supplier_id = p_supplier)
      AND (p_labels IS NULL OR (d.labels_printed_at IS NOT NULL) = p_labels)
      AND (p_source IS NULL OR d.source = p_source)
      AND (p_author IS NULL OR d.created_by = p_author)
      AND (p_reason IS NULL OR d.reason_id = p_reason
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND l.reason_id = p_reason))
      AND (p_photo IS NULL
           OR EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id AND l.photo_file_id IS NOT NULL) = p_photo)
      AND (p_pattern IS NULL
           OR d.number = p_number
           OR s.name ILIKE p_pattern
           OR EXISTS (SELECT 1 FROM reasons r WHERE r.id = d.reason_id AND r.name ILIKE p_pattern)
           OR EXISTS (SELECT 1 FROM document_lines l
                      JOIN skus k ON k.id = l.sku_id
                      JOIN products p ON p.id = k.product_id
                      LEFT JOIN reasons r ON r.id = l.reason_id
                      WHERE l.document_id = d.id
                        AND (p.name ILIKE p_pattern OR p.article ILIKE p_pattern OR r.name ILIKE p_pattern)))
$$;
GRANT EXECUTE ON FUNCTION stock_list_match(uuid, text, date, date, text, uuid, boolean, text, uuid, uuid, text, integer, boolean) TO retail_app;
