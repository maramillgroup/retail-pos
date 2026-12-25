-- Смена продолжается на другом компьютере (ADR-0082). Сама смена одна и та же: меняется shifts.device_id, здесь — кто,
-- когда, откуда и куда её перевёл и сколько наличных насчитал. Строку создаёт сервер учёта: он один решает, чья смена.
CREATE TABLE shift_moves (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    shift_id        uuid NOT NULL REFERENCES shifts ON DELETE RESTRICT,
    from_device_id  uuid NOT NULL REFERENCES devices ON DELETE RESTRICT,
    to_device_id    uuid NOT NULL REFERENCES devices ON DELETE RESTRICT,
    user_id         uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
    at              timestamptz NOT NULL,
    -- По чекам, известным серверу в этот момент: прежний компьютер мог передать не всё.
    cash_expected   bigint NOT NULL,
    cash_counted    bigint NOT NULL CHECK (cash_counted >= 0)
);
CREATE INDEX shift_moves_shift ON shift_moves (shift_id, at);
CREATE INDEX shift_moves_from ON shift_moves (from_device_id, at);
ALTER TABLE shift_moves ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON shift_moves USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Чеки прежнего компьютера пришли после закрытия смены: на сколько изменились наличные «по программе». Итоги, записанные
-- при закрытии (cash_expected, cash_diff), остаются; расхождение теперь — cash_diff - late_cash.
ALTER TABLE shifts ADD COLUMN late_cash bigint NOT NULL DEFAULT 0, ADD COLUMN late_at timestamptz;

-- Без связи продавец открывает на новом компьютере свою смену, а сервер мог уже перевести сюда прежнюю: обе принимаются,
-- текущая — открытая позже. Иначе новая смена и все её чеки остались бы на компьютере.
DROP INDEX shifts_one_open;
CREATE INDEX shifts_open ON shifts (device_id) WHERE status = 'open';
