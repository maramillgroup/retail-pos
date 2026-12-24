-- Резервные копии данных магазина (ТЗ §4.2, §9.9; ADR-0068): список; сами файлы — на диске сервера, зашифрованы.
CREATE TABLE backups (
    id          uuid PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES tenants ON DELETE RESTRICT,
    kind        text NOT NULL CHECK (kind IN ('nightly', 'manual', 'uploaded', 'before_restore')),
    size_bytes  bigint NOT NULL,
    -- На какой момент данные в копии: у загруженного файла — раньше, чем он загружен.
    data_at     timestamptz NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backups_tenant ON backups (tenant_id, created_at DESC);
ALTER TABLE backups ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON backups USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Магазины, которым пора делать ночную копию: после 03:00 по их времени, если с этих 03:00 её ещё нет.
CREATE FUNCTION backup_due() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT t.id FROM tenants t
    CROSS JOIN LATERAL (
        SELECT (date_trunc('day', (now() AT TIME ZONE t.timezone) - interval '3 hours') + interval '3 hours')
               AT TIME ZONE t.timezone AS since
    ) x
    WHERE t.status <> 'closed'
      AND NOT EXISTS (SELECT FROM backups b WHERE b.tenant_id = t.id AND b.kind = 'nightly' AND b.created_at >= x.since)
    ORDER BY t.id
$$;
REVOKE ALL ON FUNCTION backup_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION backup_due() TO retail_app;

-- Копии старше срока хранения.
CREATE FUNCTION backup_expired(days integer) RETURNS TABLE (tenant_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT b.tenant_id, b.id FROM backups b WHERE b.created_at < now() - make_interval(days => days)
$$;
REVOKE ALL ON FUNCTION backup_expired(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION backup_expired(integer) TO retail_app;

-- Миграции базы: копию из более новой версии программы в прежнюю не загрузить.
-- plpgsql, а не sql: таблицу миграций ведёт sqlx, при раскатке файлов через psql её ещё нет.
CREATE FUNCTION backup_migrations() RETURNS SETOF bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    RETURN QUERY SELECT version FROM _sqlx_migrations WHERE success ORDER BY version;
END
$$;
REVOKE ALL ON FUNCTION backup_migrations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION backup_migrations() TO retail_app;
