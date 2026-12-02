-- Роли PostgreSQL для сервера учёта (ADR-0009). Выполняется один раз суперпользователем:
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -v owner_password=… -v app_password=… -f infra/db/roles.sql
--   sudo -u postgres createdb -O retail_owner retail
-- retail_owner — владелец схемы, под ним идут только миграции.
-- retail_app — роль сервера; на неё действует row-level security (изоляция магазинов).

SELECT format('CREATE ROLE retail_owner LOGIN PASSWORD %L', :'owner_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'retail_owner') \gexec

SELECT format('CREATE ROLE retail_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'retail_app') \gexec
