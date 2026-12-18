-- Instalador para Windows (ADR 009, secciones 11 y 12; contrato docs/api/primer-uso.md 6): cuatro columnas nuevas en
-- "settings" y un trigger que protege la clave pública de las copias.

-- Carpeta de copias y del pendrive. NULL = el valor del .env (BACKUP_DIR / BACKUP_EXTRA_DIR).
ALTER TABLE "settings" ADD COLUMN "backup_dir" VARCHAR(260);
ALTER TABLE "settings" ADD COLUMN "backup_extra_dir" VARCHAR(260);

-- Clave pública (age, post-cuántica) con la que se cifran las copias. NULL = se usa BACKUP_AGE_RECIPIENT del .env.
ALTER TABLE "settings" ADD COLUMN "backup_age_recipient" TEXT;
ALTER TABLE "settings" ADD CONSTRAINT "settings_backup_age_recipient_format"
  CHECK ("backup_age_recipient" ~ '^age1pq1[a-z0-9]+$');

-- Acceso desde otros dispositivos del local (solo se usa con NETWORK_ACCESS_MODE=settings).
ALTER TABLE "settings" ADD COLUMN "network_access_enabled" BOOLEAN NOT NULL DEFAULT false;

-- La clave de las copias, una vez puesta, solo la puede cambiar o borrar el DUEÑO de la tabla (kiosco_owner).
-- De vacía a un valor puede cualquiera (el asistente de primer uso, que corre como kiosco_app).
-- SECURITY INVOKER a propósito (nunca DEFINER): current_user es quien ejecuta el UPDATE. kiosco_app no es dueño de la
-- tabla ni tiene TRIGGER (grants.sql), así que tampoco puede quitar este trigger. Error P0001 con mensaje fijo.
CREATE FUNCTION "trg_settings_backup_key_locked"() RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF OLD."backup_age_recipient" IS NOT NULL
     AND NEW."backup_age_recipient" IS DISTINCT FROM OLD."backup_age_recipient"
     AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RAISE EXCEPTION 'BACKUP_KEY_LOCKED' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "settings_backup_key_locked"
  BEFORE UPDATE ON "settings"
  FOR EACH ROW EXECUTE FUNCTION "trg_settings_backup_key_locked"();
