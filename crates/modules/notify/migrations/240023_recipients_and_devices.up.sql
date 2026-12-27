-- Получатели — у события, личное — у устройства (ADR-0102). Пусто в новых столбцах — событие в настройках ещё не
-- меняли: получатели берутся из прежних настроек ролей (notify_rules) или из реестра программы.
ALTER TABLE notify_events
    ADD COLUMN freq text CHECK (freq IN ('off', 'now', 'day', 'week', 'lead')),
    ADD COLUMN till boolean,
    ADD COLUMN everyone boolean,
    ADD COLUMN roles uuid[],
    ADD COLUMN users uuid[];

-- «Мои устройства»: общие настройки сотрудника, категории Telegram. Столбец desktop больше не читается.
ALTER TABLE notify_user_prefs
    ADD COLUMN differ boolean NOT NULL DEFAULT false,
    ADD COLUMN levels text[] NOT NULL DEFAULT '{error,warning,control,confirm,info,digest}',
    ADD COLUMN sound boolean NOT NULL DEFAULT true,
    ADD COLUMN telegram_levels text[] NOT NULL DEFAULT '{error,warning}';
DO $$
BEGIN
    PERFORM set_config('retail.sync_quiet', 'on', true);
    -- Системные уведомления были выключены — остаются только ошибки.
    UPDATE notify_user_prefs SET levels = '{error}' WHERE NOT desktop;
    PERFORM set_config('retail.sync_quiet', '', true);
END;
$$;

-- «Различные для моих устройств»: настройки одного устройства сотрудника.
CREATE TABLE notify_user_devices (
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    device_id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
    levels text[] NOT NULL,
    sound boolean NOT NULL,
    quiet_from integer NOT NULL CHECK (quiet_from BETWEEN 0 AND 1439),
    quiet_to integer NOT NULL CHECK (quiet_to BETWEEN 0 AND 1439),
    PRIMARY KEY (user_id, device_id)
);
ALTER TABLE notify_user_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notify_user_devices USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
SELECT sync_track('notify_user_devices');
