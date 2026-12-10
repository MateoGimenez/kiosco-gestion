-- Instalación de la base del kiosco en la PC con Windows (ADR 006, sección 2.3 y 8 paso 2).
-- Se corre UNA vez, como el superusuario "postgres", DESPUÉS de instalar PostgreSQL 16 y ajustar postgresql.conf y pg_hba.conf.
-- Crea los tres usuarios de base y la base vacía. Las tablas y los permisos finos los crea update-db.ps1 (migraciones + db:grants).
--
-- Las contraseñas NO se escriben en este archivo ni en la línea de comandos (quedarían en el historial de PowerShell y
-- podrían quedar en el log de PostgreSQL). El script crea los usuarios SIN contraseña; después se ponen desde psql:
--
--   psql -U postgres -h 127.0.0.1 -v ON_ERROR_STOP=1 -f deploy\windows\sql\setup-database.sql
--
--   y, ya adentro de una sesión de psql como postgres (\password no muestra lo que se escribe y manda la clave ya cifrada):
--     \password kiosco_owner
--     \password kiosco_app
--     \password kiosco_backup
--
-- Mientras no tengan contraseña, los usuarios no pueden entrar (con scram-sha-256 una clave vacía se rechaza).
--
-- Variables opcionales (-v nombre=valor):
--   db_name       nombre de la base (por defecto: kiosco)
--   test_db_name  base de prueba de restauración (por defecto: kiosco_prueba; ADR 006 6.7)
--   db_locale     configuración regional (por defecto: Spanish_Argentina.1252; en Linux, es_AR.UTF-8)
-- Se puede volver a correr: no rompe lo que ya existe ni toca las contraseñas ya puestas.

\set ON_ERROR_STOP on

\if :{?db_name}
\else
  \set db_name kiosco
\endif
\if :{?test_db_name}
\else
  \set test_db_name kiosco_prueba
\endif
\if :{?db_locale}
\else
  \set db_locale Spanish_Argentina.1252
\endif

-- ---- Usuarios ------------------------------------------------------------------------------------------------------------
-- Ninguno es superusuario ni puede crear bases o roles. Con password_encryption = scram-sha-256 la clave se guarda cifrada.
-- kiosco_backup no recibe pg_read_all_data: eso le daría lectura sobre catálogos del sistema (pg_authid, con los hashes de
-- todos los usuarios). Su SELECT sobre las tablas de la base lo da grants.sql (db:grants).
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE', r)
FROM (VALUES ('kiosco_owner'), ('kiosco_app'), ('kiosco_backup')) AS t(r)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

-- Si una instalación anterior le dio pg_read_all_data a kiosco_backup, se le quita.
SELECT 'REVOKE pg_read_all_data FROM kiosco_backup'
WHERE pg_has_role('kiosco_backup', 'pg_read_all_data', 'MEMBER') \gexec

-- ---- Base ----------------------------------------------------------------------------------------------------------------
-- UTF8 y plantilla template0 para poder elegir la configuración regional; dueña: kiosco_owner.
SELECT format('CREATE DATABASE %I OWNER kiosco_owner ENCODING ''UTF8'' TEMPLATE template0 LC_COLLATE %L LC_CTYPE %L',
              :'db_name', :'db_locale', :'db_locale')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') \gexec

\connect :db_name

-- Solo se conectan los tres usuarios y solo el dueño crea objetos (los permisos de tablas los aplica db:grants).
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO kiosco_owner, kiosco_app, kiosco_backup', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO kiosco_owner;

-- ---- Base de prueba de restauración (ADR 006 6.7.9) -------------------------------------------------------------------
-- Vacía, dueña kiosco_owner, y solo él se conecta: ahí se prueba pg_restore de las copias sin tocar la base real.
\connect postgres
SELECT format('CREATE DATABASE %I OWNER kiosco_owner ENCODING ''UTF8'' TEMPLATE template0 LC_COLLATE %L LC_CTYPE %L',
              :'test_db_name', :'db_locale', :'db_locale')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'test_db_name') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'test_db_name') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM kiosco_app, kiosco_backup', :'test_db_name') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO kiosco_owner', :'test_db_name') \gexec
\connect :db_name

-- ---- Verificaciones obligatorias al instalar (ADR 006 2.3) ------------------------------------------------------------
-- 1) Tiene que dar áéñ: los índices únicos de nombres usan lower() (modelo-datos.md 2.4).
SELECT lower('ÁÉÑ') AS "lower_de_ÁÉÑ__debe_dar_áéñ";
-- 2) Tienen que aparecer las dos extensiones (las crea la migración con kiosco_owner: son "confiables").
SELECT name AS extension_disponible FROM pg_available_extensions WHERE name IN ('unaccent', 'pg_trgm') ORDER BY name;
-- 3) Los tres usuarios, sin superusuario.
SELECT rolname, rolsuper AS superusuario FROM pg_roles WHERE rolname LIKE 'kiosco\_%' ORDER BY rolname;
