DELETE FROM reasons r
WHERE r.operation IN ('return', 'cash_diff', 'cash_in', 'cash_out') AND r.name = 'другое' AND r.use_count = 0;
