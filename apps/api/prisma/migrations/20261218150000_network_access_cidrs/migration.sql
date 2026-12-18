-- Acceso por red (ADR 009 sección 12, revisión de seguridad M1): redes que el dueño confirmó al prender el acceso.
-- Vacía = ninguna red (solo la propia PC). Al apagar el acceso, la API la vacía.
ALTER TABLE "settings" ADD COLUMN "network_access_cidrs" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
