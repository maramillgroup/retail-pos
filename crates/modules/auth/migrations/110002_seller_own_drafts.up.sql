-- Продавец правит и удаляет только свои черновики прихода и списания (замечание 134 к b1.6, ADR-0035):
-- у встроенной роли «Продавец» область этих прав — «свои». Своих ролей магазина не касается.
UPDATE role_permissions rp SET scope = 'own'
FROM roles r
WHERE r.id = rp.role_id AND r.code = 'seller'
  AND rp.permission IN ('stock.receipt.draft', 'stock.writeoff.draft');
