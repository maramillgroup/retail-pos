-- Когда подтверждение кодом выключено («Настройки › PIN и защита» или проверка без PIN-кодов), скидку и продажу без
-- остатка тоже надо записать: замечание 1002, «Внутренняя ошибка сервера» на ручной скидке.
ALTER TABLE pos_approvals DROP CONSTRAINT pos_approvals_confirmed_by_check;
ALTER TABLE pos_approvals ADD CONSTRAINT pos_approvals_confirmed_by_check CHECK (confirmed_by IN ('badge', 'pin', 'none'));

-- Оплаты ищут по чеку: список чеков, итоги смены, отчёты (замечание 1012).
CREATE INDEX pos_check_payments_check ON pos_check_payments (check_id);
