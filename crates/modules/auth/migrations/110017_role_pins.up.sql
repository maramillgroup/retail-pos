-- «PIN-код» — у каждого действия роли, права в кассе — у каждого сотрудника (ADR-0119). Колонки без NOT NULL: строка с ПК
-- прежней версии их не содержит.
ALTER TABLE roles ADD COLUMN denied text[];
ALTER TABLE roles ADD COLUMN confirm_personal boolean;
ALTER TABLE roles ADD COLUMN discount_pin boolean;
-- Действия кассы, заданные в карточке сотрудника: код права → `allow`, `ask`, `deny`; чего нет — как у роли.
ALTER TABLE users ADD COLUMN rights jsonb;
-- Возврат на большую сумму — с разрешением другого сотрудника; пусто — без предела.
ALTER TABLE users ADD COLUMN return_max bigint CHECK (return_max > 0);

-- Прежние общие настройки магазина переходят к каждой роли; не заданы — действовал список по умолчанию.
CREATE FUNCTION pg_temp.confirms(t uuid, act text) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT coalesce(
        (SELECT s.value -> 'confirm' ? act FROM settings s WHERE s.tenant_id = t AND s.key = 'security'),
        act IN ('unpost', 'return', 'cash', 'discount', 'writeoff', 'inventory', 'price'));
$$;

UPDATE role_permissions rp
SET require_pin = pg_temp.confirms(rp.tenant_id, a.act)
FROM (VALUES ('stock.unpost', 'unpost'), ('pos.return', 'return'), ('pos.cash_in_out', 'cash'),
             ('pos.shift.open_close', 'shift'), ('stock.writeoff.post', 'writeoff'),
             ('stock.inventory.post', 'inventory'), ('stock.revalue.post', 'price')) a (code, act)
WHERE rp.permission = a.code;

-- Решено владельцем: приёмка — без кода. Досрочное завершение акции и роли подтверждали кодом всегда.
UPDATE role_permissions SET require_pin = false WHERE permission = 'stock.receipt.post';
UPDATE role_permissions SET require_pin = true WHERE permission IN ('sales.promos.manage', 'settings.roles');
UPDATE roles SET discount_pin = pg_temp.confirms(tenant_id, 'discount');

-- Изъятие — у кого было «внесение и изъятие»; удаление товара из чека — у кого есть «продавать».
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT tenant_id, role_id, 'pos.cash_out', 'all', require_pin FROM role_permissions WHERE permission = 'pos.cash_in_out'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
SELECT tenant_id, role_id, 'pos.line.remove', 'all', pg_temp.confirms(tenant_id, 'remove_line')
FROM role_permissions WHERE permission = 'pos.sell'
ON CONFLICT DO NOTHING;

-- Права сотрудника: роль и карточка вместе. Ручная скидка и её предел — в `users.discount_max_bp` (ADR-0055).
CREATE FUNCTION user_rights(who uuid) RETURNS TABLE (permission text, scope text, require_pin boolean)
LANGUAGE sql STABLE AS $$
    SELECT p.permission, p.scope, p.require_pin
    FROM users u JOIN role_permissions p ON p.role_id = u.role_id
    WHERE u.id = who AND coalesce(u.rights ->> p.permission, 'allow') = 'allow'
    UNION ALL
    SELECT o.key, 'all', true
    FROM users u, jsonb_each_text(u.rights) o
    WHERE u.id = who AND o.value = 'allow'
      AND NOT EXISTS (SELECT FROM role_permissions p WHERE p.role_id = u.role_id AND p.permission = o.key)
    UNION ALL
    SELECT 'pos.discount.manual', 'all', coalesce(r.discount_pin, true)
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = who AND u.discount_max_bp IS NOT NULL;
$$;
