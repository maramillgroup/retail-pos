-- Подтверждения скидок и продаж без остатка уходят на сервер, как чеки (ADR-0044, ADR-0054).
DO $$
BEGIN
    PERFORM sync_track('pos_approvals');
END;
$$;
