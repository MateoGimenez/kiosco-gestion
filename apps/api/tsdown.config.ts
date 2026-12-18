// Empaquetado de la API para producción (ADR 001, punto 2): incluye @kiosco/shared;
// las dependencias de npm quedan en node_modules.
import { defineConfig } from 'tsdown';

export default defineConfig({
  // Los workers (bcrypt, ADR 004; Excel, ADR 008) son entradas más: queda como dist/bcrypt.worker.mjs, al lado de server.mjs.
  entry: {
    server: 'src/server.ts',
    'bcrypt.worker': 'src/modules/auth/bcrypt.worker.ts',
    // El worker que arma el Excel de los reportes (ADR 008): dist/reports.xlsx.worker.mjs.
    'reports.xlsx.worker': 'src/modules/reports/reports.xlsx.worker.ts',
    // El worker que lee la planilla de la importación de productos (etapa 8): dist/import.worker.mjs.
    'import.worker': 'src/modules/imports/import.worker.ts',
    // Comandos para la PC instalada, sin tsx (ADR 009 sección 1): dist/cli/<nombre>.mjs. Respetan KIOSCO_ENV_FILE.
    'cli/db-setup': 'scripts/db-setup.ts',
    'cli/db-grants': 'scripts/db-grants.ts',
    'cli/seed-production': 'prisma/seed-production.ts',
    'cli/seed-demo': 'scripts/seed-demo.ts',
    'cli/owner-reset': 'scripts/owner-reset.ts',
    'cli/backup-now': 'scripts/backup-now.ts',
    'cli/backup-test-restore': 'scripts/backup-test-restore.ts',
  },
  format: 'esm',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  deps: { alwaysBundle: [/^@kiosco\//] },
});
