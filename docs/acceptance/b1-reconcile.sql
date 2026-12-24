-- Сверка остатков и себестоимости для приёмки В1 (ТЗ §12.4, §12.6 шаг 5).
-- Запускается после сценария приёмки: psql -v article=A-124 -f docs/acceptance/b1-reconcile.sql
-- Блоки «@check» — сквозные правила учёта: в каждом должно получиться 0 (их же проверяет серверный тест
-- reference_set_12_4_b1). Остальные блоки — что лежит на складе по товару эталонного набора.

\if :{?article}
\else
\set article A-124
\endif

-- @check Остаток размера = сумма его движений и доставки, привязанной к приёмке (количество и себестоимость)
SELECT count(*) AS mismatches
FROM stock_balances b
FULL JOIN (SELECT store_id, sku_id, sum(qty) AS qty, sum(cost) AS cost
           FROM (SELECT store_id, sku_id, qty, cost_amount AS cost FROM stock_moves
                 UNION ALL
                 SELECT b.store_id, b.sku_id, 0, d.qty * d.unit_extra FROM batch_deliveries d JOIN batches b ON b.id = d.batch_id) x
           GROUP BY store_id, sku_id) m USING (store_id, sku_id)
WHERE coalesce(b.qty, 0) <> coalesce(m.qty, 0) OR coalesce(b.cost_amount, 0) <> coalesce(m.cost, 0);

-- Размеры, проданные без остатка с одобрения сотрудника с правом (ADR-0038 п. 8): остаток уходит в минус, партий
-- под минус нет — для них правила ниже не действуют.
-- @check Остаток размера = сумма остатков его партий (количество и себестоимость по партиям)
SELECT count(*) AS mismatches
FROM stock_balances b
FULL JOIN (SELECT store_id, sku_id, sum(qty_left) AS qty, sum(qty_left * unit_cost_total) AS cost
           FROM batches GROUP BY store_id, sku_id) p USING (store_id, sku_id)
WHERE (coalesce(b.qty, 0) <> coalesce(p.qty, 0) OR coalesce(b.cost_amount, 0) <> coalesce(p.cost, 0))
  AND sku_id NOT IN (SELECT sku_id FROM pos_check_lines WHERE no_stock_approved_by IS NOT NULL);

-- @check Отрицательных остатков нет, кроме одобренных продаж без остатка
SELECT count(*) AS mismatches FROM stock_balances
WHERE (qty < 0 OR cost_amount < 0)
  AND sku_id NOT IN (SELECT sku_id FROM pos_check_lines WHERE no_stock_approved_by IS NOT NULL);

-- @check Проведённый документ — его движения; черновик — без движений
SELECT count(*) AS mismatches
FROM documents d
WHERE d.status = 'draft'
  AND (SELECT coalesce(sum(m.qty), 0) FROM stock_moves m WHERE m.source_id = d.id) <> 0;

-- Товар эталонного набора: остаток и себестоимость остатка по размерам
SELECT p.article, coalesce(v.label, '—') AS size, b.qty, b.cost_amount / 100 AS cost_tenge
FROM products p
JOIN skus k ON k.product_id = p.id
LEFT JOIN size_values v ON v.id = k.size_value_id
LEFT JOIN stock_balances b ON b.sku_id = k.id
WHERE p.article = :'article'
ORDER BY v.sort_order;

-- Итого по товару: пар и себестоимость остатка, ₸
SELECT sum(b.qty) AS pairs, sum(b.cost_amount) / 100 AS cost_tenge
FROM products p JOIN skus k ON k.product_id = p.id JOIN stock_balances b ON b.sku_id = k.id
WHERE p.article = :'article';

-- Партии товара: из какого прихода, сколько пришло и осталось, по какой цене
SELECT d.number AS receipt_no, v.label AS size, bt.qty_in, bt.qty_left, bt.unit_cost / 100 AS unit_cost_tenge,
       bt.cost_known
FROM batches bt
JOIN skus k ON k.id = bt.sku_id
JOIN products p ON p.id = k.product_id
LEFT JOIN size_values v ON v.id = k.size_value_id
JOIN documents d ON d.id = bt.receipt_doc_id
WHERE p.article = :'article'
ORDER BY d.number, v.sort_order;

-- Документы по товару: вид, номер, состояние, количество и себестоимость строк
SELECT d.doc_type, d.number, d.status, d.source, sum(l.qty) AS qty, sum(l.cost_amount) / 100 AS cost_tenge,
       d.unpost_reason
FROM documents d
JOIN document_lines l ON l.document_id = d.id
JOIN skus k ON k.id = l.sku_id
JOIN products p ON p.id = k.product_id
WHERE p.article = :'article'
GROUP BY d.id
ORDER BY d.doc_type, d.number;

-- Аудит документов по товару: кто и что сделал (проведение, отмена) и чем подтвердил
SELECT d.doc_type, d.number, a.action, a.confirmed_by, a.comment, u.first_name AS by_user
FROM audit_log a
JOIN documents d ON d.id = a.entity_id
LEFT JOIN users u ON u.id = a.user_id
WHERE a.entity = 'documents'
  AND a.action IN ('post', 'unpost')
  AND d.id IN (SELECT l.document_id FROM document_lines l JOIN skus k ON k.id = l.sku_id
               JOIN products p ON p.id = k.product_id WHERE p.article = :'article')
ORDER BY a.at;

-- Цена продажи товара и история цен
SELECT p.sale_price / 100 AS sale_price_tenge,
       (SELECT string_agg(h.old_price / 100 || ' → ' || h.new_price / 100 || ' (' || h.source_type || ')', '; ' ORDER BY h.at)
        FROM price_history h WHERE h.product_id = p.id) AS price_history
FROM products p WHERE p.article = :'article';
