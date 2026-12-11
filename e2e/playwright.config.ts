// Configuración de Playwright (tests e2e). Se corre desde la raíz: `npm run test:e2e`.
// Levanta la API y la web en puertos propios (no pisa un `npm run dev` abierto) y siempre
// contra la base `kiosco_test`: si DATABASE_URL_TEST no termina en `_test`, se aborta.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const rootDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const rootEnv = resolve(rootDir, '.env');
// Sin pisar variables ya definidas (en CI vienen del entorno).
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
if (!testDatabaseUrl) {
  throw new Error(
    'Falta DATABASE_URL_TEST (ver .env.example). Los e2e solo usan la base de pruebas.',
  );
}
const dbName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\//, ''));
if (!dbName.endsWith('_test')) {
  throw new Error(
    `Los e2e solo corren contra una base cuyo nombre termina en "_test" (la URL apunta a "${dbName}").`,
  );
}

const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5183);
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

// En esta máquina Chromium viene preinstalado; en CI se instala con `npx playwright install`.
const localChromium = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const executablePath = !process.env.CI && existsSync(localChromium) ? localChromium : undefined;

// Adjuntos de las compras: carpeta temporal propia de la corrida (nunca la de desarrollo). La config se
// carga también en el proceso de los workers: la variable hace que todos usen la misma carpeta.
process.env.E2E_UPLOADS_DIR ??= mkdtempSync(join(tmpdir(), 'kiosco-e2e-uploads-'));

// Copias de seguridad cifradas (etapa 8): solo si hay un `age` 1.3 o más nuevo en AGE_BIN_DIR (en CI lo instala
// el workflow). Todo va a una carpeta temporal propia de la corrida, con un par de claves de PRUEBA recién
// generado: la clave privada queda ahí (nunca en el repo) y se borra al terminar. Sin `age`, las copias quedan
// apagadas y el spec de copias se saltea.
function backupEnv(): Record<string, string> {
  const ageDir = process.env.AGE_BIN_DIR;
  if (!ageDir || !existsSync(join(ageDir, 'age-keygen'))) return {};
  if (!process.env.E2E_BACKUP_ROOT) {
    const root = mkdtempSync(join(tmpdir(), 'kiosco-e2e-backup-'));
    mkdirSync(join(root, 'copias'));
    mkdirSync(join(root, 'tmp'));
    const keyFile = join(root, 'clave-privada-de-prueba.txt');
    execFileSync(join(ageDir, 'age-keygen'), ['-pq', '-o', keyFile], { stdio: 'ignore' });
    process.env.E2E_BACKUP_ROOT = root;
    process.env.E2E_BACKUP_KEY_FILE = keyFile;
    process.env.E2E_BACKUP_RECIPIENT = execFileSync(join(ageDir, 'age-keygen'), ['-y', keyFile], {
      encoding: 'utf8',
    }).trim();
  }
  // pg_dump solo lee: se conecta a la base de pruebas (sin el parámetro `schema` de Prisma, que pg_dump no entiende).
  const url = new URL(testDatabaseUrl!);
  url.search = '';
  return {
    BACKUP_DIR: join(process.env.E2E_BACKUP_ROOT, 'copias'),
    BACKUP_TMP_DIR: join(process.env.E2E_BACKUP_ROOT, 'tmp'),
    BACKUP_DATABASE_URL: url.toString(),
    BACKUP_AGE_RECIPIENT: process.env.E2E_BACKUP_RECIPIENT!,
    AGE_BIN_DIR: ageDir,
  };
}

// Entorno de los dos servidores: base de pruebas, puertos de e2e y sin salir de la máquina.
const serverEnv = {
  ...(process.env as Record<string, string>),
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl,
  JWT_SECRET: process.env.JWT_SECRET || randomBytes(48).toString('base64url'),
  LOCAL_BIND: '127.0.0.1',
  LOCAL_PORT: String(API_PORT),
  LOG_LEVEL: 'warn',
  UPLOADS_DIR: process.env.E2E_UPLOADS_DIR,
  // Los e2e entran muchas veces desde la misma IP en pocos minutos: sin esto, el límite por minuto
  // de la puerta local (30 por IP) corta los tests con LOGIN_RATE_LIMITED. Los bloqueos por usuario siguen igual.
  LOGIN_MAX_PER_MINUTE_IP: '1000',
  ...backupEnv(),
};

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: resolve(rootDir, 'test-results'),
  globalSetup: './global-setup.ts',
  // Una sola base compartida: sin paralelismo entre archivos.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['list'], ['html', { outputFolder: resolve(rootDir, 'playwright-report'), open: 'never' }]]
    : [['list']],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
  ],
  webServer: [
    {
      name: 'api',
      // Playwright levanta los servidores ANTES del global setup: en una base nueva (sin tablas) la API
      // se caía al arrancar. Por eso se aplican las migraciones (es idempotente) antes de iniciarla.
      command: 'npm run db:test:prepare --silent && npx tsx apps/api/src/server.ts',
      cwd: rootDir,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: 'web',
      command: `npm run dev -w @kiosco/web -- --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: rootDir,
      url: WEB_URL,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
