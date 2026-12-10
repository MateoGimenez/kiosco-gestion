-- Permisos de la base del kiosco (ADR 006, sección 2.3). Se corre con el usuario DUEÑO (kiosco_owner) y es REPETIBLE:
-- hay que correrlo después de cada migración (`npm run db:grants`), así toda tabla nueva queda con los permisos correctos.
-- No va dentro de las migraciones a propósito: en desarrollo y en CI hay un solo usuario y estos roles no existen.
--
-- Tres usuarios de base:
--   kiosco_owner  dueño de la base y de las tablas; corre las migraciones. No es superusuario.
--   kiosco_app    la aplicación (DATABASE_URL): SELECT, INSERT y UPDATE en las tablas; DELETE solo en las tablas donde el
--                 código borra filas (hoy "sessions"); en "audit_logs" SOLO SELECT e INSERT. Sin TRUNCATE, sin REFERENCES,
--                 sin TRIGGER y sin poder crear, cambiar ni borrar tablas.
--   kiosco_backup las copias (BACKUP_DATABASE_URL): solo lectura: SELECT en tablas y secuencias (sin pg_read_all_data, que
--                 también leería catálogos del sistema como pg_authid).
--
-- Los roles los crea deploy/windows/sql/setup-database.sql (como postgres). Si falta alguno, este script falla en el primer GRANT.

-- ---- Base de datos: conectarse solo los tres usuarios -------------------------------------------------------------
-- (El nombre de la base se toma de la conexión: sirve igual para "kiosco" que para una restaurada o de prueba.)
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM kiosco_app, kiosco_backup', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO kiosco_owner, kiosco_app, kiosco_backup', current_database());
END
$$;

-- ---- Esquema: nadie crea objetos salvo el dueño ---------------------------------------------------------------------
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM kiosco_app, kiosco_backup;
GRANT USAGE ON SCHEMA public TO kiosco_app, kiosco_backup;

-- ---- kiosco_app: tablas ------------------------------------------------------------------------------------------------
-- Se parte de cero (REVOKE ALL) para que el script también QUITE permisos que sobren, no solo agregue.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM kiosco_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO kiosco_app;

-- Tablas donde el código borra filas (buscado con delete/deleteMany en apps/api/src): hoy solo las sesiones.
GRANT DELETE ON "sessions" TO kiosco_app;

-- La auditoría solo se lee y se agrega: ni UPDATE, ni DELETE, ni TRUNCATE.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM kiosco_app;

-- El registro de migraciones de Prisma es cosa del dueño: la aplicación no lo necesita.
REVOKE ALL ON "_prisma_migrations" FROM kiosco_app;

-- ---- kiosco_app: secuencias (los ids autonuméricos) ------------------------------------------------------------------
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM kiosco_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kiosco_app;

-- ---- Tablas y secuencias futuras ----------------------------------------------------------------------------------------
-- Una tabla creada después por kiosco_owner (una migración) ya nace con SELECT, INSERT y UPDATE para la aplicación.
-- El DELETE y la excepción de una tabla de auditoría se siguen diciendo acá arriba, y este script se corre después de migrar.
ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO kiosco_app;
ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO kiosco_app;

-- ---- kiosco_backup: solo lectura -----------------------------------------------------------------------------------------
-- Solo SELECT sobre las tablas y secuencias de este esquema (lo que necesita pg_dump). No usa pg_read_all_data a propósito:
-- esa membresía también da lectura sobre catálogos del sistema (pg_authid con los hashes de las claves de todos los roles).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM kiosco_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO kiosco_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM kiosco_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO kiosco_backup;

-- Lo que cree después kiosco_owner (migraciones) también nace legible para las copias.
ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO kiosco_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO kiosco_backup;
