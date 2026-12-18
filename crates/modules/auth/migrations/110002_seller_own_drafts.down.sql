UPDATE role_permissions rp SET scope = 'all'
FROM roles r
WHERE r.id = rp.role_id AND r.code = 'seller'
  AND rp.permission IN ('stock.receipt.draft', 'stock.writeoff.draft');
