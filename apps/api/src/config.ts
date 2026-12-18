// Carga y validación de la configuración (ADR 001, punto 5).
// Un solo .env en la RAÍZ del repo. Si falta algo obligatorio o está mal, la API no arranca.
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ipaddr from 'ipaddr.js';
import { z } from 'zod';

/** Raíz del repo (esta carpeta está a la misma profundidad en `src/` y en `dist/`). */
const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

/** Valores de ejemplo que nunca se aceptan como clave de sesión. */
const PLACEHOLDER_SECRET = /^(cambiar|changeme|change_me|ejemplo|example|secret|password)/i;

const LOOPBACK_HOSTS = ['127.0.0.1', '::1'];

/** Si están definidas pero vacías, es un error (no se cae al valor por defecto en silencio). */
const REJECT_IF_EMPTY = ['LOCAL_CIDRS', 'LOCAL_ALLOWED_HOSTS'];

/** Redes de Tailscale: no pueden formar parte de "el local" (ADR 003, punto 3). */
const TAILSCALE_CIDRS = ['100.64.0.0/10', 'fd7a:115c:a1e0::/48'];

/**
 * "El local" solo puede ser una red privada: loopback, privadas (RFC 1918), link-local o ULA.
 * Así un rango como 0.0.0.0/1 o ::/1 (casi todo internet) no pasa como "local".
 */
const PRIVATE_RANGES: [string, number][] = [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
  ['::1', 128],
  ['fe80::', 10],
  ['fc00::', 7],
];

function isPrivateRange(range: [ipaddr.IPv4 | ipaddr.IPv6, number]): boolean {
  const [addr, bits] = range;
  return PRIVATE_RANGES.some(([base, baseBits]) => {
    const parsed = ipaddr.parse(base);
    return parsed.kind() === addr.kind() && bits >= baseBits && addr.match([parsed, baseBits]);
  });
}

/** Nombre de host (sin esquema, puerto ni barra). */
const HOSTNAME_PATTERN = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/** Dos rangos CIDR se superponen si uno contiene la dirección base del otro. */
function cidrsOverlap(
  a: [ipaddr.IPv4 | ipaddr.IPv6, number],
  b: [ipaddr.IPv4 | ipaddr.IPv6, number],
) {
  if (a[0].kind() !== b[0].kind()) return false;
  return a[0].match(b) || b[0].match(a);
}

function parseCidr(value: string): [ipaddr.IPv4 | ipaddr.IPv6, number] | null {
  if (!value.includes('/') || !ipaddr.isValidCIDR(value)) return null;
  return ipaddr.parseCIDR(value);
}

function isIp(value: string): boolean {
  return ipaddr.isValid(value);
}

/** Lista separada por comas, sin vacíos intermedios. */
function splitList(value: string): string[] {
  return value.split(',').map((v) => v.trim().toLowerCase());
}

/** Hosts desde los que se puede leer la base para las copias: solo la propia PC (ADR 006 sección 4). */
const BACKUP_DB_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

export interface BackupConfig {
  /** Carpeta que sube Google Drive. `null` = copias apagadas (desarrollo y tests). */
  dir: string | null;
  tmpDir: string | null;
  extraDir: string | null;
  /** Usuario de solo lectura. Nunca se registra: lleva la contraseña. */
  databaseUrl: string | null;
  pgBinDir: string | null;
  /** Dónde está `age` (vacío = PATH). */
  ageBinDir: string | null;
  /**
   * Clave PÚBLICA `age1pq1…` con la que se cifra todo. `null` si falta o no sirve (mirá `ageRecipientProblem`): una
   * clave privada pegada por error NUNCA se guarda acá (ni se registra).
   */
  ageRecipient: string | null;
  ageRecipientProblem: 'MISSING' | 'INVALID' | 'PRIVATE_KEY' | null;
  maxAgeHours: number;
  /** Problemas de la configuración (sin valores): la API arranca igual y el estado dice NOT_CONFIGURED. */
  problems: string[];
}

/** Lee las variables de copias sin lanzar nada: lo que está mal queda en `problems`. */
function parseBackupConfig(env: {
  BACKUP_DIR?: string | undefined;
  BACKUP_TMP_DIR?: string | undefined;
  BACKUP_EXTRA_DIR?: string | undefined;
  BACKUP_DATABASE_URL?: string | undefined;
  PG_BIN_DIR?: string | undefined;
  AGE_BIN_DIR?: string | undefined;
  BACKUP_AGE_RECIPIENT?: string | undefined;
  BACKUP_MAX_AGE_HOURS?: string | undefined;
}): BackupConfig {
  const problems: string[] = [];
  const dir = env.BACKUP_DIR ? resolve(REPO_ROOT, env.BACKUP_DIR) : null;
  const tmpDir = env.BACKUP_TMP_DIR ? resolve(REPO_ROOT, env.BACKUP_TMP_DIR) : null;
  const extraDir = env.BACKUP_EXTRA_DIR ? resolve(REPO_ROOT, env.BACKUP_EXTRA_DIR) : null;

  let maxAgeHours = 12;
  if (env.BACKUP_MAX_AGE_HOURS) {
    const n = Number(env.BACKUP_MAX_AGE_HOURS);
    if (/^\d{1,2}$/.test(env.BACKUP_MAX_AGE_HOURS) && n >= 1 && n <= 72) maxAgeHours = n;
    else problems.push('BACKUP_MAX_AGE_HOURS: tiene que ser un número entero de 1 a 72.');
  }

  if (dir) {
    if (!tmpDir) problems.push('BACKUP_TMP_DIR: falta definirla (hace falta con BACKUP_DIR).');
    else if (!relative(dir, tmpDir).startsWith('..') && !isAbsolute(relative(dir, tmpDir))) {
      problems.push('BACKUP_TMP_DIR: no puede estar dentro de BACKUP_DIR.');
    }
    if (!env.BACKUP_DATABASE_URL) {
      problems.push('BACKUP_DATABASE_URL: falta definirla (hace falta con BACKUP_DIR).');
    } else {
      try {
        const url = new URL(env.BACKUP_DATABASE_URL);
        if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error('protocolo');
        if (!BACKUP_DB_HOSTS.includes(url.hostname.toLowerCase())) {
          problems.push(
            'BACKUP_DATABASE_URL: el servidor tiene que ser la propia PC (127.0.0.1, localhost o ::1).',
          );
        }
      } catch {
        problems.push('BACKUP_DATABASE_URL: tiene que ser una URL de PostgreSQL válida.');
      }
    }
  }
  // Clave pública de cifrado (ADR 006 6.7.7). El valor jamás va a un mensaje.
  const rawRecipient = (env.BACKUP_AGE_RECIPIENT ?? '').trim();
  let ageRecipient: string | null = null;
  let ageRecipientProblem: BackupConfig['ageRecipientProblem'] = null;
  if (!rawRecipient) ageRecipientProblem = 'MISSING';
  else if (/^AGE-SECRET-KEY-/i.test(rawRecipient)) ageRecipientProblem = 'PRIVATE_KEY';
  else if (!/^age1pq1[a-z0-9]+$/.test(rawRecipient)) ageRecipientProblem = 'INVALID';
  else ageRecipient = rawRecipient;
  return {
    dir,
    tmpDir,
    extraDir,
    databaseUrl: env.BACKUP_DATABASE_URL || null,
    pgBinDir: env.PG_BIN_DIR ? resolve(REPO_ROOT, env.PG_BIN_DIR) : null,
    ageBinDir: env.AGE_BIN_DIR ? resolve(REPO_ROOT, env.AGE_BIN_DIR) : null,
    ageRecipient,
    ageRecipientProblem,
    maxAgeHours,
    problems,
  };
}

/** Lo que `settings` puede reemplazar de la configuración de copias (ADR 009 sección 11). `null` = usar el `.env`. */
export interface BackupSettingsOverrides {
  backupDir: string | null;
  backupExtraDir: string | null;
  backupAgeRecipient: string | null;
}

/** Clasifica una clave pública de cifrado: nunca devuelve el valor en un mensaje. */
function classifyRecipient(
  raw: string,
): Pick<BackupConfig, 'ageRecipient' | 'ageRecipientProblem'> {
  const value = raw.trim();
  if (!value) return { ageRecipient: null, ageRecipientProblem: 'MISSING' };
  if (/^AGE-SECRET-KEY-/i.test(value))
    return { ageRecipient: null, ageRecipientProblem: 'PRIVATE_KEY' };
  if (!/^age1pq1[a-z0-9]+$/.test(value))
    return { ageRecipient: null, ageRecipientProblem: 'INVALID' };
  return { ageRecipient: value, ageRecipientProblem: null };
}

/**
 * Aplica lo guardado en `settings` sobre la configuración del `.env`: carpeta, carpeta extra y clave pública.
 * Una columna NULL deja el valor del `.env`. Las demás reglas (BACKUP_TMP_DIR, URL de la base) no cambian.
 */
export function applyBackupOverrides(
  base: BackupConfig,
  overrides: BackupSettingsOverrides,
): BackupConfig {
  const problems = base.problems.filter(
    (p) =>
      !p.startsWith('BACKUP_DIR:') &&
      !p.startsWith('BACKUP_TMP_DIR:') &&
      !p.startsWith('BACKUP_DATABASE_URL:'),
  );
  const dir = overrides.backupDir ? resolve(overrides.backupDir) : base.dir;
  const extraDir = overrides.backupExtraDir ? resolve(overrides.backupExtraDir) : base.extraDir;
  const recipient = overrides.backupAgeRecipient
    ? classifyRecipient(overrides.backupAgeRecipient)
    : { ageRecipient: base.ageRecipient, ageRecipientProblem: base.ageRecipientProblem };
  // Las reglas que dependen de la carpeta principal se revisan de nuevo con la carpeta vigente.
  if (dir) {
    if (!base.tmpDir) problems.push('BACKUP_TMP_DIR: falta definirla (hace falta con BACKUP_DIR).');
    else if (
      !relative(dir, base.tmpDir).startsWith('..') &&
      !isAbsolute(relative(dir, base.tmpDir))
    ) {
      problems.push('BACKUP_TMP_DIR: no puede estar dentro de BACKUP_DIR.');
    }
    if (!base.databaseUrl)
      problems.push('BACKUP_DATABASE_URL: falta definirla (hace falta con BACKUP_DIR).');
    else {
      const withUrl = parseBackupConfig({
        BACKUP_DIR: dir,
        BACKUP_TMP_DIR: base.tmpDir ?? undefined,
        BACKUP_DATABASE_URL: base.databaseUrl,
      });
      problems.push(...withUrl.problems.filter((p) => p.startsWith('BACKUP_DATABASE_URL:')));
    }
  }
  return { ...base, dir, extraDir, ...recipient, problems };
}

const booleanString = z.enum(['true', 'false']).transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'Tiene que ser una URL de PostgreSQL (postgresql://...).'),
    // Clave para firmar las sesiones: larga, al azar y distinta del ejemplo.
    JWT_SECRET: z
      .string()
      .refine((v) => Buffer.byteLength(v, 'utf8') >= 32, 'Tiene que tener al menos 32 bytes.')
      .refine((v) => !PLACEHOLDER_SECRET.test(v), 'No puede ser el valor de ejemplo.'),
    // USR-07: la sesión dura "hasta 12 horas". La remota no puede durar más que la local.
    SESSION_HOURS: z.coerce.number().int().min(1).max(12).default(12),
    REMOTE_SESSION_HOURS: z.coerce.number().int().min(1).max(12).default(4),
    // Límite de intentos de login (ADR 003, punto 7).
    LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
    LOGIN_WINDOW_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    // Topes de intentos de login por minuto: por puerta y, en la local, por IP del socket.
    LOGIN_MAX_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(120),
    LOGIN_MAX_PER_MINUTE_IP: z.coerce.number().int().min(5).max(1_000).default(30),
    BCRYPT_COST: z.coerce.number().int().max(14).default(12),
    // Redes y nombres de la puerta local. Por defecto, lo más cerrado: solo la propia PC.
    LOCAL_CIDRS: z.string().default('127.0.0.1/32,::1/128'),
    LOCAL_ALLOWED_HOSTS: z.string().default('localhost,127.0.0.1,::1'),
    REMOTE_HOST: z.string().optional(),
    // Puerta local (mostrador y WiFi del local).
    LOCAL_BIND: z.string().min(1).default('0.0.0.0'),
    LOCAL_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    // PORT es el nombre histórico de la variable (.env.example): se usa si no hay LOCAL_PORT.
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    // Puerta remota (etapa 9): preparada pero apagada.
    REMOTE_ENABLED: booleanString.default(false),
    REMOTE_BIND: z.string().min(1).default('127.0.0.1'),
    REMOTE_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    // Adjuntos de compras (ADR 005): carpeta en disco y tamaño máximo de cada archivo.
    UPLOADS_DIR: z.string().trim().min(1).default('./data/uploads'),
    UPLOAD_MAX_MB: z
      .string()
      .regex(/^\d{1,2}$/, 'Tiene que ser un número entero de 1 a 25.')
      .transform(Number)
      .refine((n) => n >= 1 && n <= 25, 'Tiene que ser un número entero de 1 a 25.')
      .default(10),
    // Copias de seguridad (etapa 8, ADR 006 sección 4). Todo es opcional y se revisa al arrancar SIN frenar la API
    // (un error de copias nunca puede dejar al kiosco sin vender): por eso acá solo son textos.
    BACKUP_DIR: z.string().trim().optional(),
    BACKUP_TMP_DIR: z.string().trim().optional(),
    BACKUP_EXTRA_DIR: z.string().trim().optional(),
    BACKUP_DATABASE_URL: z.string().trim().optional(),
    PG_BIN_DIR: z.string().trim().optional(),
    AGE_BIN_DIR: z.string().trim().optional(),
    BACKUP_AGE_RECIPIENT: z.string().trim().optional(),
    BACKUP_MAX_AGE_HOURS: z.string().trim().optional(),
    // Instalador (ADR 009). `env` (por defecto): redes y escucha salen del .env, como en desarrollo.
    // `settings`: manda `settings.network_access_enabled` y las redes se calculan solas (sección 12).
    NETWORK_ACCESS_MODE: z.enum(['env', 'settings']).default('env'),
    // Solo para validar que la PC instalada (con archivo de configuración propio) use el modo `settings`.
    KIOSCO_ENV_FILE: z.string().trim().optional(),
    // Modo de ejemplo (ADR 009 sección 13): lo fija el proceso padre al arrancar el hijo; no se configura a mano.
    KIOSCO_DEMO: booleanString.default(false),
    // Base y puerto del proceso de ejemplo que arranca `POST /api/demo/start` (solo en la API real).
    DEMO_DATABASE_URL: z.string().trim().optional(),
    DEMO_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  })
  .superRefine((env, ctx) => {
    const fail = (name: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [name], message });

    // PC instalada (KIOSCO_ENV_FILE): el acceso por red lo manda `settings`. Con `env`, LOCAL_BIND=0.0.0.0 por defecto
    // dejaría la API abierta a la red aunque el dueño lo tenga apagado.
    if (env.KIOSCO_ENV_FILE && env.NETWORK_ACCESS_MODE !== 'settings') {
      fail(
        'NETWORK_ACCESS_MODE',
        'Con KIOSCO_ENV_FILE tiene que ser "settings" (si falta, la API quedaría abierta a toda la red).',
      );
    }

    // bcrypt: de 10 a 14; solo en tests se acepta desde 4 (tests rápidos).
    const minCost = env.NODE_ENV === 'test' ? 4 : 10;
    if (env.BCRYPT_COST < minCost) fail('BCRYPT_COST', `Tiene que estar entre ${minCost} y 14.`);

    if (env.REMOTE_SESSION_HOURS > env.SESSION_HOURS) {
      fail('REMOTE_SESSION_HOURS', 'No puede ser mayor que SESSION_HOURS.');
    }

    // LOCAL_CIDRS: bien formada, sin "todo internet" y sin superponerse con Tailscale.
    const cidrs = splitList(env.LOCAL_CIDRS);
    const parsed = cidrs.map(parseCidr);
    if (cidrs.some((c) => c === '') || parsed.some((p) => p === null)) {
      fail('LOCAL_CIDRS', 'Tiene que ser una lista de redes CIDR (ej.: 192.168.1.0/24).');
    } else {
      const ranges = parsed as [ipaddr.IPv4 | ipaddr.IPv6, number][];
      if (ranges.some(([, bits]) => bits === 0)) {
        fail('LOCAL_CIDRS', 'No puede incluir todo internet (0.0.0.0/0 o ::/0).');
      }
      const tailscale = TAILSCALE_CIDRS.map((c) => parseCidr(c)!);
      if (ranges.some((r) => tailscale.some((t) => cidrsOverlap(r, t)))) {
        fail('LOCAL_CIDRS', 'No puede superponerse con las direcciones de Tailscale.');
      } else if (!ranges.every(isPrivateRange)) {
        fail(
          'LOCAL_CIDRS',
          'Solo se aceptan redes del local: loopback, privadas (10.x, 172.16-31.x, 192.168.x), link-local o ULA (fc00::/7).',
        );
      }
    }

    // LOCAL_ALLOWED_HOSTS: solo nombres o IP (sin esquema, puerto ni barra).
    const hosts = splitList(env.LOCAL_ALLOWED_HOSTS);
    if (hosts.some((h) => !(HOSTNAME_PATTERN.test(h) || ipaddr.IPv6.isValid(h)))) {
      fail(
        'LOCAL_ALLOWED_HOSTS',
        'Tiene que ser una lista de nombres o IP, sin http://, puerto ni "/".',
      );
    }

    // REMOTE_HOST: obligatorio con la puerta remota; nombre válido, no IP, distinto de los locales.
    const remoteHost = env.REMOTE_HOST?.trim().toLowerCase();
    if (env.REMOTE_ENABLED && !remoteHost)
      fail('REMOTE_HOST', 'Hace falta con REMOTE_ENABLED=true.');
    if (remoteHost) {
      if (!HOSTNAME_PATTERN.test(remoteHost) || isIp(remoteHost)) {
        fail('REMOTE_HOST', 'Tiene que ser un nombre de host (no una IP) sin http:// ni puerto.');
      } else if (hosts.includes(remoteHost)) {
        fail('REMOTE_HOST', 'No puede figurar también en LOCAL_ALLOWED_HOSTS.');
      }
    }

    if (env.REMOTE_PORT === (env.LOCAL_PORT ?? env.PORT ?? 3000)) {
      fail('REMOTE_PORT', 'No puede ser igual a LOCAL_PORT.');
    }

    // Los adjuntos nunca se sirven como archivos estáticos: no pueden estar en la carpeta del frontend.
    const uploadsDir = resolve(REPO_ROOT, env.UPLOADS_DIR);
    const webDir = resolve(REPO_ROOT, 'apps/web');
    const rel = relative(webDir, uploadsDir);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      fail('UPLOADS_DIR', 'No puede estar dentro de la carpeta del frontend (apps/web).');
    }

    // La puerta remota solo puede escuchar en loopback: a ella llega únicamente el proxy local.
    if (!LOOPBACK_HOSTS.includes(env.REMOTE_BIND)) {
      ctx.addIssue({
        code: 'custom',
        path: ['REMOTE_BIND'],
        message: 'Tiene que ser una dirección de loopback (127.0.0.1 o ::1).',
      });
    }
  })
  .transform((env) => ({
    // En el modo de ejemplo las copias están apagadas siempre, aunque hubiera variables.
    backup: env.KIOSCO_DEMO ? parseBackupConfig({}) : parseBackupConfig(env),
    demo: env.KIOSCO_DEMO,
    demoProcess: { databaseUrl: env.DEMO_DATABASE_URL ?? null, port: env.DEMO_PORT ?? null },
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    sessionHours: env.SESSION_HOURS,
    remoteSessionHours: env.REMOTE_SESSION_HOURS,
    bcryptCost: env.BCRYPT_COST,
    login: {
      maxAttempts: env.LOGIN_MAX_ATTEMPTS,
      windowMinutes: env.LOGIN_WINDOW_MINUTES,
      lockMinutes: env.LOGIN_LOCK_MINUTES,
      maxPerMinuteDoor: env.LOGIN_MAX_PER_MINUTE,
      maxPerMinuteIp: env.LOGIN_MAX_PER_MINUTE_IP,
    },
    network: {
      mode: env.NETWORK_ACCESS_MODE,
      localCidrs: splitList(env.LOCAL_CIDRS),
      localAllowedHosts: splitList(env.LOCAL_ALLOWED_HOSTS),
      remoteHost: env.REMOTE_HOST?.trim().toLowerCase() ?? null,
    },
    local: { bind: env.LOCAL_BIND, port: env.LOCAL_PORT ?? env.PORT ?? 3000 },
    remote: { enabled: env.REMOTE_ENABLED, bind: env.REMOTE_BIND, port: env.REMOTE_PORT },
    uploads: {
      /** Ruta absoluta (una relativa se toma desde la raíz del repo). */
      dir: resolve(REPO_ROOT, env.UPLOADS_DIR),
      maxMb: env.UPLOAD_MAX_MB,
      maxBytes: env.UPLOAD_MAX_MB * 1024 * 1024,
    },
  }));

export type AppConfig = z.infer<typeof envSchema>;

/** Error de configuración: el mensaje lista cada variable mal, SIN mostrar sus valores. */
export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Configuración inválida:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Valida un objeto de variables de entorno (por ejemplo `process.env`). Lanza ConfigError. */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  // Una variable vacía (como "JWT_SECRET=" en .env.example) cuenta como no definida.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(
      ([k, v]) => v !== undefined && (v.trim() !== '' || REJECT_IF_EMPTY.includes(k)),
    ),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => {
        const name = i.path.join('.') || '(general)';
        return i.code === 'invalid_type' && cleaned[name] === undefined
          ? `${name}: falta definirla.`
          : `${name}: ${i.message}`;
      }),
    );
  }
  return result.data;
}

/**
 * Carga la configuración desde un archivo, sin pisar las variables que ya estén en el entorno.
 *  - Con `KIOSCO_ENV_FILE` (PC instalada, ADR 009 sección 4): ese archivo (ruta absoluta). Si no existe, lanza
 *    ConfigError: la API no arranca y lo dice (no se cae al .env del repo en silencio).
 *  - Sin la variable: el .env de la raíz del repo (ruta explícita, no la carpeta actual); si no existe, no hace nada.
 */
export function loadRootEnvFile(env: Record<string, string | undefined> = process.env): void {
  const explicit = env.KIOSCO_ENV_FILE?.trim();
  if (explicit) {
    if (!isAbsolute(explicit)) {
      throw new ConfigError(['KIOSCO_ENV_FILE: tiene que ser una ruta absoluta.']);
    }
    if (!existsSync(explicit)) {
      throw new ConfigError(['KIOSCO_ENV_FILE: el archivo de configuración no existe.']);
    }
    process.loadEnvFile(explicit);
    return;
  }
  const envPath = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
}
