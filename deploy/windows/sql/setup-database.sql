-- Instalación de la base del kiosco en la PC con Windows (ADR 006, sección 2.3 y 8 paso 2).
-- Se corre UNA vez, como el superusuario "postgres", DESPUÉS de instalar PostgreSQL 16 y ajustar postgresql.conf y pg_hba.conf.
-- Crea los tres usuarios de base y la base vacía. Las tablas y los permisos finos los crea update-db.ps1 (migraciones + db:grants).
--
-- Las contraseñas NO están en este archivo: se pasan por variable de psql al correrlo (nunca se guardan en el repo):
--
--   psql -U postgres -h 127.0.0.1 -v ON_ERROR_STOP=1 ^
--        -v owner_pw="<clave de kiosco_owner>" -v app_pw="<clave de kiosco_app>" -v backup_pw="<clave de kiosco_backup>" ^
--        -f deploy\windows\sql\setup-database.sql
--
-- Variables opcionales:
--   db_name    nombre de la base (por defecto: kiosco)
--   db_locale  configuración regional (por defecto: Spanish_Argentina.1252; en Linux, es_AR.UTF-8)
-- Se puede volver a correr: no rompe lo que ya existe y deja las contraseñas que se pasen ahora.

\set ON_ERROR_STOP on

\if :{?owner_pw}
\else
  \echo 'Falta -v owner_pw=... (contraseña de kiosco_owner)'
  \quit
\endif
\if :{?app_pw}
\else
  \echo 'Falta -v app_pw=... (contraseña de kiosco_app)'
  \quit
\endif
\if :{?backup_pw}
\else
  \echo 'Falta -v backup_pw=... (contraseña de kiosco_backup)'
  \quit
\endif
\if :{?db_name}
\else
  \set db_name kiosco
\endif
\if :{?db_locale}
\else
  \set db_locale Spanish_Argentina.1252
\endif

-- ---- Usuarios ------------------------------------------------------------------------------------------------------------
-- Ninguno es superusuario ni puede crear bases o roles (no se les pone NOINHERIT: kiosco_backup necesita HEREDAR pg_read_all_data). Con password_encryption = scram-sha-256 la clave se guarda cifrada.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE', r)
FROM (VALUES ('kiosco_owner'), ('kiosco_app'), ('kiosco_backup')) AS t(r)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

SELECT format('ALTER ROLE kiosco_owner PASSWORD %L', :'owner_pw') \gexec
SELECT format('ALTER ROLE kiosco_app PASSWORD %L', :'app_pw') \gexec
SELECT format('ALTER ROLE kiosco_backup PASSWORD %L', :'backup_pw') \gexec

-- Las copias leen todo con pg_read_all_data (PostgreSQL 14 o más); no escriben nada.
GRANT pg_read_all_data TO kiosco_backup;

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

-- ---- Verificaciones obligatorias al instalar (ADR 006 2.3) ------------------------------------------------------------
-- 1) Tiene que dar áéñ: los índices únicos de nombres usan lower() (modelo-datos.md 2.4).
SELECT lower('ÁÉÑ') AS "lower_de_ÁÉÑ__debe_dar_áéñ";
-- 2) Tienen que aparecer las dos extensiones (las crea la migración con kiosco_owner: son "confiables").
SELECT name AS extension_disponible FROM pg_available_extensions WHERE name IN ('unaccent', 'pg_trgm') ORDER BY name;
-- 3) Los tres usuarios, sin superusuario.
SELECT rolname, rolsuper AS superusuario FROM pg_roles WHERE rolname LIKE 'kiosco\_%' ORDER BY rolname;
