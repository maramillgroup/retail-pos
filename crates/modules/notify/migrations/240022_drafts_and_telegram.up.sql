-- Замечание 628: сотрудник заблокировал бота — чат отвязывается, в «Настройках» снова «Подключить» (привязки всех
-- магазинов: роль сервера RLS не пускает).
CREATE FUNCTION notify_telegram_drop(p_chat bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DELETE FROM notify_telegram WHERE chat_id = p_chat;
$$;
GRANT EXECUTE ON FUNCTION notify_telegram_drop(bigint) TO retail_app;

-- Замечание 634: черновик, который его автор провести не может (у роли нет права), — ждёт того, кто может. Полчаса без
-- правок: документ уже собран, а не набирается. Проверка идёт по всем магазинам сразу, мимо RLS.
CREATE FUNCTION notify_waiting_drafts()
RETURNS TABLE (tenant_id uuid, store_id uuid, doc_id uuid, doc_type text, number integer, author text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT d.tenant_id, d.store_id, d.id, d.doc_type, d.number,
           u.first_name || coalesce(' ' || left(nullif(u.last_name, ''), 1) || '.', '')
    FROM documents d JOIN users u ON u.id = d.created_by
    WHERE d.status = 'draft' AND d.doc_type IN ('receipt', 'writeoff', 'revalue') AND d.number IS NOT NULL
      AND d.updated_at BETWEEN now() - interval '7 days' AND now() - interval '30 minutes'
      AND NOT EXISTS (SELECT FROM role_permissions p
                      WHERE p.role_id = u.role_id AND p.permission = 'stock.' || d.doc_type || '.post')
$$;
GRANT EXECUTE ON FUNCTION notify_waiting_drafts() TO retail_app;
