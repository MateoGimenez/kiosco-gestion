// Primer uso e instalador (ADR 009): piezas sin base de datos.
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PASSWORD, SetupCompleteRequestSchema } from '@kiosco/shared';
import { applyBackupOverrides, ConfigError, loadConfig, loadRootEnvFile } from '../src/config';
import { scramSha256Verifier } from '../src/install/scram';
import { buildTestApp, clientFor, testConfig } from './helpers';
import { classifyNetworks, NetworkState, type NicAddress } from '../src/network-state';
import { validateBackupFolders, type FolderCheckDeps } from '../src/modules/setup/backup-folders';
import { SetupState } from '../src/modules/setup/setup.state';
import { DEMO_PASSWORD as SEED_DEMO_PASSWORD } from '../prisma/seed-demo';

const nic = (cidr: string, internal = false): NicAddress => ({
  address: cidr.split('/')[0]!,
  cidr,
  family: cidr.includes(':') ? 'IPv6' : 'IPv4',
  internal,
});

describe('redes de las placas (ADR 009 sección 12)', () => {
  it('192.168.1.34/24 -> 192.168.1.0/24 (y la IP queda como host)', () => {
    const r = classifyNetworks([nic('192.168.1.34/24')]);
    expect(r.networks).toEqual(['192.168.1.0/24']);
    expect(r.addresses).toEqual(['192.168.1.34']);
    expect(r.ignored).toEqual([]);
  });

  it('10.0.0.5/8 es muy grande: se ignora y se avisa', () => {
    const r = classifyNetworks([nic('10.0.0.5/8')]);
    expect(r.networks).toEqual([]);
    expect(r.ignored).toEqual(['10.0.0.0/8']);
  });

  it('Tailscale, link-local y públicas se ignoran', () => {
    const r = classifyNetworks([
      nic('100.101.1.2/10'),
      nic('fd7a:115c:a1e0::5/48'),
      nic('169.254.1.1/16'),
      nic('8.8.8.8/24'),
    ]);
    expect(r.networks).toEqual([]);
    expect(r.ignored).toEqual(
      expect.arrayContaining([
        '100.64.0.0/10',
        'fd7a:115c:a1e0::/48',
        '169.254.0.0/16',
        '8.8.8.0/24',
      ]),
    );
  });

  it('ULA /64 se acepta; 172.16/12 con /16 o más chica también; fe80:: y loopback no cuentan', () => {
    const r = classifyNetworks([
      nic('fd12:3456::1/64'),
      nic('172.18.0.1/16'),
      nic('fe80::1/64'),
      nic('127.0.0.1/8', true),
    ]);
    expect(r.networks).toEqual(['fd12:3456::/64', '172.18.0.0/16']);
    expect(r.ignored).toEqual([]);
  });

  it('172.16.0.1/12 es muy grande', () => {
    expect(classifyNetworks([nic('172.16.0.1/12')]).ignored).toEqual(['172.16.0.0/12']);
  });
});

describe('NetworkState', () => {
  const nics = () => [nic('192.168.1.34/24'), nic('10.0.0.5/8')];

  it('con env usa LOCAL_CIDRS y LOCAL_ALLOWED_HOSTS tal cual (localhost incluido)', () => {
    const state = NetworkState.fromConfig(testConfig());
    expect(state.isLocalAddress('192.168.1.7')).toBe(true);
    expect(state.isLocalAddress('192.168.2.7')).toBe(false);
    expect(state.allowsHost('localhost')).toBe(true);
  });

  it('con settings y apagado: solo loopback y sin localhost', () => {
    const state = new NetworkState({ mode: 'settings', enabled: false, nics });
    expect(state.isLocalAddress('127.0.0.1')).toBe(true);
    expect(state.isLocalAddress('::1')).toBe(true);
    expect(state.isLocalAddress('192.168.1.7')).toBe(false);
    expect(state.allowsHost('127.0.0.1')).toBe(true);
    expect(state.allowsHost('localhost')).toBe(false);
    expect(state.allowsHost('192.168.1.34')).toBe(false);
    expect(state.snapshot.addresses).toEqual([]);
  });

  it('con settings y prendido: solo cuentan las redes confirmadas; localhost sigue afuera', () => {
    const state = new NetworkState({
      mode: 'settings',
      enabled: true,
      confirmed: ['192.168.1.0/24'],
      nics,
    });
    expect(state.isLocalAddress('192.168.1.7')).toBe(true);
    expect(state.isLocalAddress('10.0.0.7')).toBe(false);
    expect(state.allowsHost('192.168.1.34')).toBe(true);
    expect(state.allowsHost('localhost')).toBe(false);
    expect(state.snapshot.ignored).toEqual(['10.0.0.0/8']);
    expect(state.snapshot.networks).toEqual(['192.168.1.0/24']);
    expect(state.snapshot.pending).toEqual([]);
  });

  it('prendido sin confirmar nada: ninguna red entra (quedan pendientes)', () => {
    const state = new NetworkState({ mode: 'settings', enabled: true, nics });
    expect(state.isLocalAddress('192.168.1.7')).toBe(false);
    expect(state.allowsHost('192.168.1.34')).toBe(false);
    expect(state.snapshot.pending).toEqual(['192.168.1.0/24']);
  });

  it('una red nueva (VPN, WSL) que aparece después NO entra sola: queda pendiente', () => {
    let current = [nic('192.168.1.34/24')];
    const state = new NetworkState({
      mode: 'settings',
      enabled: true,
      confirmed: ['192.168.1.0/24'],
      nics: () => current,
    });
    current = [nic('192.168.1.34/24'), nic('172.20.0.1/16'), nic('192.168.50.2/24')];
    state.refresh();
    expect(state.isLocalAddress('172.20.5.5')).toBe(false);
    expect(state.isLocalAddress('192.168.50.9')).toBe(false);
    expect(state.allowsHost('172.20.0.1')).toBe(false);
    expect(state.isLocalAddress('192.168.1.9')).toBe(true);
    expect(state.snapshot.pending.sort()).toEqual(['172.20.0.0/16', '192.168.50.0/24']);
    // El dueño la confirma: ahora sí.
    state.setEnabled(true, ['192.168.1.0/24', '172.20.0.0/16']);
    expect(state.isLocalAddress('172.20.5.5')).toBe(true);
    expect(state.allowsHost('172.20.0.1')).toBe(true);
    // Al apagar, la lista se borra.
    state.setEnabled(false);
    expect(state.confirmed).toEqual([]);
    expect(state.isLocalAddress('192.168.1.9')).toBe(false);
  });

  it('refresh() toma el cambio de IP', () => {
    let current = [nic('192.168.1.34/24')];
    const state = new NetworkState({
      mode: 'settings',
      enabled: true,
      confirmed: ['192.168.1.0/24', '192.168.5.0/24'],
      nics: () => current,
    });
    expect(state.allowsHost('192.168.1.34')).toBe(true);
    current = [nic('192.168.5.9/24')];
    state.refresh();
    expect(state.allowsHost('192.168.1.34')).toBe(false);
    expect(state.allowsHost('192.168.5.9')).toBe(true);
  });
});

describe('Host con acceso por red (settings): localhost no entra a la app real', () => {
  it('403 HOST_NOT_ALLOWED con Host: localhost', async () => {
    const config = testConfig({ NETWORK_ACCESS_MODE: 'settings' });
    const network = NetworkState.fromConfig(config, false, () => []);
    const app = buildTestApp('local', { network });
    const client = clientFor(app, 'local');
    const res = await client.get('/api/setup/status');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('HOST_NOT_ALLOWED');
  });
});

describe('SetupState', () => {
  it('la sexta llamada en 10 minutos se rechaza y avisa cuánto esperar', () => {
    let now = 0;
    const state = new SetupState(() => now);
    for (let i = 0; i < 5; i += 1) {
      const b = state.begin();
      expect(b.ok).toBe(true);
      if (b.ok) b.done();
      now += 1000;
    }
    const sixth = state.begin();
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
    now += 11 * 60_000;
    expect(state.begin().ok).toBe(true);
  });

  it('una en curso bloquea a otra', () => {
    const state = new SetupState();
    expect(state.begin().ok).toBe(true);
    expect(state.begin().ok).toBe(false);
  });

  it('la clave pendiente vence a los 60 minutos y cada una reemplaza a la anterior', () => {
    let now = 0;
    const state = new SetupState(() => now);
    state.setPending('age1pq1aaa');
    state.setPending('age1pq1bbb');
    expect(state.matchesPending('age1pq1aaa')).toBe(false);
    expect(state.matchesPending('age1pq1bbb')).toBe(true);
    now += 61 * 60_000;
    expect(state.matchesPending('age1pq1bbb')).toBe(false);
  });
});

describe('verificador SCRAM-SHA-256', () => {
  it('tiene el formato de PostgreSQL y usa 4096 iteraciones', () => {
    const v = scramSha256Verifier('clave', Buffer.alloc(16, 1));
    expect(v).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(v).not.toContain('clave');
  });
  it('misma contraseña y otra sal dan otro verificador', () => {
    expect(scramSha256Verifier('x')).not.toBe(scramSha256Verifier('x'));
  });
});

describe('KIOSCO_ENV_FILE', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kiosco-env-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('carga ese archivo en lugar del .env del repo', async () => {
    const file = join(dir, 'kiosco.env');
    await writeFile(file, 'KIOSCO_TEST_ENV_FILE_VAR=desde-el-archivo\n');
    delete process.env.KIOSCO_TEST_ENV_FILE_VAR;
    try {
      loadRootEnvFile({ KIOSCO_ENV_FILE: file });
      expect(process.env.KIOSCO_TEST_ENV_FILE_VAR).toBe('desde-el-archivo');
    } finally {
      delete process.env.KIOSCO_TEST_ENV_FILE_VAR;
    }
  });

  it('si no existe, lanza ConfigError con un mensaje claro (la API no arranca)', () => {
    expect(() => loadRootEnvFile({ KIOSCO_ENV_FILE: join(dir, 'no-esta.env') })).toThrow(
      ConfigError,
    );
    expect(() => loadRootEnvFile({ KIOSCO_ENV_FILE: join(dir, 'no-esta.env') })).toThrow(
      /KIOSCO_ENV_FILE/,
    );
  });

  it('una ruta relativa se rechaza', () => {
    expect(() => loadRootEnvFile({ KIOSCO_ENV_FILE: 'kiosco.env' })).toThrow(/absoluta/);
  });
});

describe('configuración nueva', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
    JWT_SECRET: 'b'.repeat(48),
  };
  it('por defecto: acceso por red en env y sin modo de ejemplo', () => {
    const c = loadConfig(base);
    expect(c.network.mode).toBe('env');
    expect(c.demo).toBe(false);
    expect(c.demoProcess).toEqual({ databaseUrl: null, port: null });
  });
  it('KIOSCO_DEMO apaga las copias aunque haya variables', () => {
    const c = loadConfig({
      ...base,
      KIOSCO_DEMO: 'true',
      BACKUP_DIR: '/tmp/x',
      BACKUP_TMP_DIR: '/tmp/y',
      BACKUP_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x',
    });
    expect(c.demo).toBe(true);
    expect(c.backup.dir).toBeNull();
  });
  it('con KIOSCO_ENV_FILE el acceso por red tiene que ser "settings"; los comandos que cargan el mismo archivo andan', () => {
    const withFile = { ...base, KIOSCO_ENV_FILE: '/x/kiosco.env' };
    expect(() => loadConfig(withFile)).toThrow(/NETWORK_ACCESS_MODE/);
    expect(() => loadConfig({ ...withFile, NETWORK_ACCESS_MODE: 'env' })).toThrow(ConfigError);
    expect(loadConfig({ ...withFile, NETWORK_ACCESS_MODE: 'settings' }).network.mode).toBe(
      'settings',
    );
    // Sin KIOSCO_ENV_FILE (desarrollo y tests) sigue valiendo env.
    expect(loadConfig(base).network.mode).toBe('env');
  });
  it('NETWORK_ACCESS_MODE inválido no se acepta', () => {
    expect(() => loadConfig({ ...base, NETWORK_ACCESS_MODE: 'otro' })).toThrow(ConfigError);
  });
});

describe('copias: lo de settings manda sobre el .env', () => {
  const env = loadConfig({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
    JWT_SECRET: 'b'.repeat(48),
    BACKUP_DIR: '/data/copias',
    BACKUP_TMP_DIR: '/data/tmp',
    BACKUP_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x',
    BACKUP_AGE_RECIPIENT: 'age1pq1envkey',
  }).backup;
  const none = { backupDir: null, backupExtraDir: null, backupAgeRecipient: null };

  it('columnas NULL: queda el valor del .env', () => {
    const c = applyBackupOverrides(env, none);
    expect(c.dir).toBe(env.dir);
    expect(c.ageRecipient).toBe('age1pq1envkey');
  });
  it('con valores: reemplazan carpeta, extra y clave', () => {
    const c = applyBackupOverrides(env, {
      backupDir: '/otra/copias',
      backupExtraDir: '/pendrive/copias',
      backupAgeRecipient: 'age1pq1settingskey',
    });
    expect(c.dir).toBe('/otra/copias');
    expect(c.extraDir).toBe('/pendrive/copias');
    expect(c.ageRecipient).toBe('age1pq1settingskey');
    expect(c.problems).toEqual([]);
  });
  it('sin carpeta en el .env, la de settings alcanza si hay BACKUP_TMP_DIR y la URL', () => {
    const noDir = loadConfig({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
      JWT_SECRET: 'b'.repeat(48),
      BACKUP_TMP_DIR: '/data/tmp',
      BACKUP_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x',
    }).backup;
    expect(noDir.dir).toBeNull();
    const c = applyBackupOverrides(noDir, { ...none, backupDir: '/data/copias' });
    expect(c.dir).toBe('/data/copias');
    expect(c.problems).toEqual([]);
  });
  it('una clave privada pegada en settings nunca queda como clave', () => {
    const c = applyBackupOverrides(env, { ...none, backupAgeRecipient: 'AGE-SECRET-KEY-PQ-1XYZ' });
    expect(c.ageRecipient).toBeNull();
    expect(c.ageRecipientProblem).toBe('PRIVATE_KEY');
  });
});

describe('esquemas compartidos', () => {
  it('la contraseña de ejemplo del login es la del seed', () => {
    expect(DEMO_PASSWORD).toBe(SEED_DEMO_PASSWORD);
  });
  it('SetupCompleteRequest rechaza campos desconocidos y rutas que no son de Windows', () => {
    const ok = {
      storeName: 'Kiosco',
      owner: { username: 'pepe', fullName: 'Pepe', password: 'unaClaveLarga' },
      backupDir: null,
      backupExtraDir: 'E:\\KioscoCopias',
      recipient: null,
    };
    expect(SetupCompleteRequestSchema.safeParse(ok).success).toBe(true);
    expect(SetupCompleteRequestSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    for (const bad of ['\\\\servidor\\recurso', 'E:\\..\\x', 'relativa\\x', 'E:\\a\u0001b']) {
      expect(SetupCompleteRequestSchema.safeParse({ ...ok, backupExtraDir: bad }).success).toBe(
        false,
      );
    }
  });
});

describe('validación de carpetas de copias', () => {
  let root: string;
  let deps: FolderCheckDeps;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'kiosco-folders-'));
    deps = {
      envDir: join(root, 'main'),
      tmpDir: join(root, 'data', 'tmp'),
      uploadsDir: join(root, 'data', 'uploads'),
    };
    await mkdir(deps.uploadsDir, { recursive: true });
    await mkdir(deps.tmpDir!, { recursive: true });
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const reason = async (
    input: { backupDir: string | null; backupExtraDir: string | null },
    d = deps,
  ) => {
    try {
      await validateBackupFolders(input, d);
      return null;
    } catch (err) {
      return (err as { details?: { field?: string; reason?: string } }).details ?? 'otro error';
    }
  };

  it('una carpeta común (que no existe) se acepta y se crea', async () => {
    expect(await reason({ backupDir: join(root, 'copias'), backupExtraDir: null })).toBeNull();
  });
  it('dentro de UPLOADS_DIR o BACKUP_TMP_DIR: FORBIDDEN_LOCATION', async () => {
    expect(await reason({ backupDir: join(deps.uploadsDir, 'x'), backupExtraDir: null })).toEqual({
      field: 'backupDir',
      reason: 'FORBIDDEN_LOCATION',
    });
    expect(await reason({ backupDir: deps.tmpDir, backupExtraDir: null })).toEqual({
      field: 'backupDir',
      reason: 'FORBIDDEN_LOCATION',
    });
  });
  it('la raíz de la unidad: FORBIDDEN_LOCATION', async () => {
    expect(await reason({ backupDir: '/', backupExtraDir: null })).toEqual({
      field: 'backupDir',
      reason: 'FORBIDDEN_LOCATION',
    });
  });
  it('otra unidad que BACKUP_TMP_DIR: DIFFERENT_DRIVE', async () => {
    expect(
      await reason(
        { backupDir: join(root, 'copias2'), backupExtraDir: null },
        {
          ...deps,
          volumeOf: (p) => (p.startsWith(root) && p.includes('copias2') ? 'e:\\' : 'c:\\'),
        },
      ),
    ).toEqual({ field: 'backupDir', reason: 'DIFFERENT_DRIVE' });
  });
  it('un enlace en la ruta: IS_LINK', async () => {
    const real = join(root, 'real');
    await mkdir(real, { recursive: true });
    await symlink(real, join(root, 'enlace'));
    expect(
      await reason({ backupDir: join(root, 'enlace', 'copias'), backupExtraDir: null }),
    ).toEqual({
      field: 'backupDir',
      reason: 'IS_LINK',
    });
  });
  it('el pendrive igual o dentro de la carpeta principal: SAME_AS_MAIN', async () => {
    const main = join(root, 'principal');
    expect(await reason({ backupDir: main, backupExtraDir: main })).toEqual({
      field: 'backupExtraDir',
      reason: 'SAME_AS_MAIN',
    });
    expect(await reason({ backupDir: main, backupExtraDir: join(main, 'sub') })).toEqual({
      field: 'backupExtraDir',
      reason: 'SAME_AS_MAIN',
    });
    // Con backupDir null se compara con la de la instalación.
    expect(await reason({ backupDir: null, backupExtraDir: deps.envDir })).toEqual({
      field: 'backupExtraDir',
      reason: 'SAME_AS_MAIN',
    });
  });
  it('validar NO crea carpetas', async () => {
    const dir = join(root, 'no-se-crea', 'adentro');
    expect(await reason({ backupDir: dir, backupExtraDir: null })).toBeNull();
    await expect(stat(join(root, 'no-se-crea'))).rejects.toThrow();
  });
  it('nombres cortos 8.3 (~) o que terminan en punto o espacio: INVALID_NAME', async () => {
    for (const bad of [join(root, 'COPIAS~1'), join(root, 'copias.'), join(root, 'copias ')]) {
      expect(await reason({ backupDir: bad, backupExtraDir: null })).toEqual({
        field: 'backupDir',
        reason: 'INVALID_NAME',
      });
    }
  });
  it('compara las rutas reales: el pendrive dentro de la principal por otra forma de escribirla', async () => {
    const main = join(root, 'real-main');
    await mkdir(main, { recursive: true });
    // `real-main/./sub/../x` resuelve dentro de `main`
    expect(
      await reason({ backupDir: main, backupExtraDir: join(root, 'real-main', '.', 'sub', 'x') }),
    ).toEqual({ field: 'backupExtraDir', reason: 'SAME_AS_MAIN' });
  });
  it('una carpeta donde no se puede escribir: NOT_WRITABLE', async () => {
    const file = join(root, 'archivo.txt');
    await writeFile(file, 'x');
    expect(await reason({ backupDir: join(file, 'adentro'), backupExtraDir: null })).toEqual({
      field: 'backupDir',
      reason: 'NOT_WRITABLE',
    });
  });
});
