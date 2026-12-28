CREATE OR REPLACE FUNCTION auth_owner_lookup(p_email text)
RETURNS TABLE (tenant_id uuid, user_id uuid, password_hash text, access_closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT u.tenant_id, u.id, u.password_hash, u.access_closed_at
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE lower(u.email) = lower(p_email) AND r.code = 'owner'
$$;
DROP INDEX users_email_tenant;
DROP INDEX users_email;
CREATE UNIQUE INDEX users_email ON users (lower(email)) WHERE email IS NOT NULL;
DROP TABLE owner_requests;
DROP TABLE email_codes;
