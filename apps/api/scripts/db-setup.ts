// `node dist/cli/db-setup.mjs --secrets <secretos.json> --port <puerto de la base>` (ADR 009 sección 3).
// Lo corre el instalador elevado. Lee las contraseñas del archivo (nunca por argumentos), se conecta como `postgres` a
// 127.0.0.1:<puerto> y deja usuarios, bases y permisos. Sale con 0; si falla, con 1 y UNA línea JSON en stderr:
// {"codigo":"...","mensaje":"..."} (sin secretos).
import { readFileSync } from 'node:fs';
import { DbSetupError, parseSecrets, runDbSetup } from '../src/install/db-setup';

function fail(codigo: string, mensaje: string): never {
  process.stderr.write(`${JSON.stringify({ codigo, mensaje })}\n`);
  process.exit(1);
}

function parseArgs(argv: string[]): { secrets: string; port: number } {
  let secrets: string | undefined;
  let port: number | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--secrets' && argv[i + 1]) secrets = argv[++i]!;
    else if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else fail('USO', 'Uso: db-setup.mjs --secrets <secretos.json> --port <puerto de la base>');
  }
  if (!secrets || port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail('USO', 'Uso: db-setup.mjs --secrets <secretos.json> --port <puerto de la base>');
  }
  return { secrets, port };
}

async function main(): Promise<void> {
  const { secrets: file, port } = parseArgs(process.argv.slice(2));
  let raw: unknown;
  try {
    // utf-8 sin BOM (por si el instalador lo escribió con uno).
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new DbSetupError('SECRETS_UNREADABLE', 'No se pudo leer secretos.json.');
  }
  const secrets = parseSecrets(raw);
  await runDbSetup({
    port,
    adminPassword: secrets.postgres,
    passwords: secrets,
    log: (m) => console.log(m),
  });
}

main().catch((err: unknown) => {
  if (err instanceof DbSetupError) fail(err.code, err.message);
  // Cualquier otro error: solo el nombre, nunca el mensaje (podría llevar datos de la conexión).
  fail(
    'DB_SETUP_FAILED',
    `No se pudo preparar la base de datos (${err instanceof Error ? err.name : 'error'}).`,
  );
});
