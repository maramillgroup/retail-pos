DROP TABLE notify_user_devices;
ALTER TABLE notify_user_prefs DROP COLUMN telegram_levels, DROP COLUMN sound, DROP COLUMN levels, DROP COLUMN differ;
ALTER TABLE notify_events DROP COLUMN users, DROP COLUMN roles, DROP COLUMN everyone, DROP COLUMN till, DROP COLUMN freq;
