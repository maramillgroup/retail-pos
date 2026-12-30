-- Черновик правят на нескольких устройствах сразу (ADR-0137). Строка одного размера, добавленная на двух компьютерах,
-- должна быть одной строкой: её номер считается от документа и размера (у списания — ещё и причины), а не случаен.
CREATE FUNCTION document_line_id(doc uuid, sku uuid, reason uuid DEFAULT NULL, words text DEFAULT NULL) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
    SELECT md5(doc::text || ':' || sku::text || ':' || coalesce(reason::text, '') || ':' || coalesce(words, ''))::uuid
$$;
GRANT EXECUTE ON FUNCTION document_line_id(uuid, uuid, uuid, text) TO retail_app;

-- Две новые строки с разных компьютеров приходят под одним порядковым номером: порядок сервер выправляет сам.
ALTER TABLE document_lines DROP CONSTRAINT document_lines_document_id_line_no_key;
CREATE INDEX document_lines_document ON document_lines (document_id, line_no);

-- Размеры, которые переоценка добавляет сама, — с тем же номером на каждом компьютере.
CREATE OR REPLACE FUNCTION stock_revalue_sync(p_store uuid, p_doc uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    added integer;
    changed integer;
BEGIN
    INSERT INTO document_lines (id, tenant_id, document_id, line_no, sku_id, qty, sale_price, new_price,
                                reason_id, comment, photo_file_ids)
    SELECT document_line_id(d.id, k.id), d.tenant_id, d.id,
           ((SELECT COALESCE(max(x.line_no), 0) FROM document_lines x WHERE x.document_id = d.id)
            + row_number() OVER (PARTITION BY d.id ORDER BY f.first_line, v.sort_order, k.id))::smallint,
           k.id, b.qty, p.sale_price, f.new_price, f.reason_id, f.comment, f.photo_file_ids
    FROM documents d
    JOIN LATERAL (SELECT DISTINCT ON (k0.product_id) k0.product_id, l0.line_no AS first_line, l0.new_price,
                         l0.reason_id, l0.comment, l0.photo_file_ids
                  FROM document_lines l0 JOIN skus k0 ON k0.id = l0.sku_id
                  WHERE l0.document_id = d.id
                  ORDER BY k0.product_id, l0.line_no) f ON true
    JOIN skus k ON k.product_id = f.product_id
    JOIN products p ON p.id = k.product_id
    LEFT JOIN size_values v ON v.id = k.size_value_id
    JOIN stock_balances b ON b.store_id = d.store_id AND b.sku_id = k.id AND b.qty > 0
    WHERE d.store_id = p_store AND d.doc_type = 'revalue' AND d.status = 'draft'
      AND (p_doc IS NULL OR d.id = p_doc)
      AND NOT EXISTS (SELECT 1 FROM document_lines e WHERE e.document_id = d.id AND e.sku_id = k.id);
    GET DIAGNOSTICS added = ROW_COUNT;

    UPDATE document_lines l SET qty = q.qty, sale_price = q.price
    FROM (SELECT l2.id, GREATEST(COALESCE(b.qty, 0), 0) AS qty, p.sale_price AS price
          FROM document_lines l2
          JOIN documents d ON d.id = l2.document_id
          JOIN skus k ON k.id = l2.sku_id
          JOIN products p ON p.id = k.product_id
          LEFT JOIN stock_balances b ON b.store_id = d.store_id AND b.sku_id = l2.sku_id
          WHERE d.store_id = p_store AND d.doc_type = 'revalue' AND d.status = 'draft'
            AND (p_doc IS NULL OR d.id = p_doc)) q
    WHERE l.id = q.id AND (l.qty <> q.qty OR l.sale_price <> q.price);
    GET DIAGNOSTICS changed = ROW_COUNT;

    IF added + changed > 0 THEN
        UPDATE documents d SET total_qty = t.qty, total_sale = t.sale, total_sale_new = t.sale_new
        FROM (SELECT l.document_id, COALESCE(sum(l.qty), 0)::int AS qty,
                     COALESCE(sum(l.qty::bigint * l.sale_price), 0)::bigint AS sale,
                     COALESCE(sum(l.qty::bigint * COALESCE(l.new_price, l.sale_price)), 0)::bigint AS sale_new
              FROM document_lines l
              WHERE l.document_id IN (SELECT x.id FROM documents x
                                      WHERE x.store_id = p_store AND x.doc_type = 'revalue' AND x.status = 'draft'
                                        AND (p_doc IS NULL OR x.id = p_doc))
              GROUP BY l.document_id) t
        WHERE t.document_id = d.id AND d.store_id = p_store AND d.doc_type = 'revalue' AND d.status = 'draft'
          AND (p_doc IS NULL OR d.id = p_doc);
    END IF;
    RETURN added + changed;
END
$$;
