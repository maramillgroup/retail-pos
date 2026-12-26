ALTER TABLE pos_checks DROP CONSTRAINT pos_checks_share_by_check;
UPDATE pos_checks SET share_by = split_part(share_by, '_', 1) WHERE share_by LIKE '%\_sellers';
ALTER TABLE pos_checks ADD CONSTRAINT pos_checks_share_by_check
    CHECK (share_by IS NULL OR (share_by IN ('day', 'month') AND seller_id IS NULL));
