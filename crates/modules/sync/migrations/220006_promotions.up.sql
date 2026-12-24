-- Акции уходят с ПК на сервер, как карточки (ADR-0044, ADR-0065).
DO $$
BEGIN
    PERFORM sync_track('promotions');
    PERFORM sync_track('promotion_items');
END;
$$;
