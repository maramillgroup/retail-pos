DROP INDEX shift_staff_user_open;
DROP INDEX shift_staff_one_open;
CREATE UNIQUE INDEX shift_staff_one_open ON shift_staff (user_id) WHERE ended_at IS NULL;
DROP INDEX pos_check_lines_original;
