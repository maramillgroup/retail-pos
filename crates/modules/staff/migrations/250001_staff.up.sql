-- Модуль staff (ТЗ §6.8, §9.7): кадровые данные сотрудника. Учётная запись, PIN-код и бейдж — таблицы auth.
CREATE TABLE staff_profiles (
    user_id          uuid PRIMARY KEY REFERENCES users ON DELETE RESTRICT,
    tenant_id        uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    personal_tax_id  text CHECK (char_length(personal_tax_id) <= 20),
    position         text CHECK (char_length(position) BETWEEN 1 AND 60),
    hired_at         date,
    whatsapp         text CHECK (whatsapp ~ '^\+[1-9][0-9]{6,14}$'),
    birth_date       date,
    note             text CHECK (char_length(note) <= 500),
    created_at       timestamptz NOT NULL DEFAULT now(),
    created_by       uuid,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    updated_by       uuid,
    version          integer NOT NULL DEFAULT 1
);

DO $$
BEGIN
    ALTER TABLE staff_profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON staff_profiles
        USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
    PERFORM sync_track('staff_profiles');
END $$;
