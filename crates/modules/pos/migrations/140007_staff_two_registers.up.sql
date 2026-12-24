-- Без связи две кассы не знают друг о друге: один сотрудник может оказаться на смене на обеих (ADR-0063). Сервер
-- принимает обе записи — иначе все чеки второй смены остались бы на компьютере. На одной кассе при связи
-- это по-прежнему проверяет программа.
DROP INDEX shift_staff_one_open;
CREATE UNIQUE INDEX shift_staff_one_open ON shift_staff (shift_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX shift_staff_user_open ON shift_staff (user_id) WHERE ended_at IS NULL;
CREATE INDEX pos_check_lines_original ON pos_check_lines (original_line_id) WHERE original_line_id IS NOT NULL;
