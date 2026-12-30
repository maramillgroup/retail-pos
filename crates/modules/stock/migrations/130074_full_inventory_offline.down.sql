DROP INDEX documents_open_inventory;
CREATE UNIQUE INDEX documents_one_full_inventory ON documents (store_id)
    WHERE doc_type = 'inventory' AND inventory_kind = 'full' AND status IN ('counting', 'review');
