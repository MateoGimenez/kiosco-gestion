// Armado de KioscoSetup.exe (ADR 009, secciones 1 y 6).
// Uso: npm run instalador   (opciones: --skip-install, --skip-build, --skip-iscc)
// Variantes para probar la actualización (reusan el staging del armado normal y solo recompilan Inno):
//   --solo-inno            no baja piezas ni rearma el staging: usa build/instalador/staging ya armado
//   --version <x.y.z>      pisa la versión del instalador y de instalacion.json (la de la app sale de package.json)
//   --migracion-rota       agrega, SOLO en este armado, una migración al final cuyo SQL falla (SELECT 1/0)
//   --salida <nombre.exe>  nombre del archivo final (por defecto KioscoSetup.exe)
// KIOSCO_DOCKER_OPTS (opcional): opciones extra para `docker run` de Inno, separadas por espacios.
// Un solo comando: baja y verifica las piezas, compila el monorepo, arma la carpeta de la app
// de producción para Windows x64 y compila kiosco.iss con Inno Setup 7.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  cpSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  chmodSync,
  unlinkSync,
} from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import http from 'node:http';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateRawSync, zstdDecompressSync } from 'node:zlib';
import { platform } from 'node:os';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..', '..');
const CACHE = join(RAIZ, '.cache', 'instalador');
const SALIDA = join(RAIZ, 'build', 'instalador');
const STAGING = join(SALIDA, 'staging');
const args = new Set(process.argv.slice(2));
const ES_WINDOWS = platform() === 'win32';
const versions = JSON.parse(readFileSync(join(AQUI, 'versions.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
function argValue(name) {
  const a = process.argv.slice(2);
  const i = a.indexOf(name);
  if (i < 0) return null;
  if (i + 1 >= a.length || a[i + 1].startsWith('--')) {
    console.error(`ERROR: ${name} necesita un valor`);
    process.exit(1);
  }
  return a[i + 1];
}
const VERSION_APP = pkg.version;
const VERSION = argValue('--version') || pkg.version;
const SALIDA_EXE = argValue('--salida') || 'KioscoSetup.exe';
const SOLO_INNO = args.has('--solo-inno');
const MIGRACION_ROTA = args.has('--migracion-rota');
if (!/^\d+\.\d+\.\d+$/.test(VERSION)) {
  console.error(`ERROR: versión inválida: ${VERSION}`);
  process.exit(1);
}
if (!/^[\w.-]+\.exe$/.test(SALIDA_EXE)) {
  console.error(`ERROR: --salida tiene que ser un nombre de archivo .exe: ${SALIDA_EXE}`);
  process.exit(1);
}

const t0 = Date.now();
const lap = (txt) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${txt}`);
const fail = (msg) => {
  console.error(`\nERROR: ${msg}`);
  process.exit(1);
};
if (typeof http.setGlobalProxyFromEnv === 'function') http.setGlobalProxyFromEnv();

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, {
    stdio: 'inherit',
    shell: ES_WINDOWS && /\.(cmd|bat)$|^npm$/.test(cmd),
    ...opts,
  });
  if (r.status !== 0) fail(`Falló: ${cmd} ${cmdArgs.join(' ')}`);
}

// ---------------------------------------------------------------- descargas verificadas
function sha256File(path) {
  return new Promise((ok, ko) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => ok(h.digest('hex')))
      .on('error', ko);
  });
}

async function download(url, dest) {
  const tmp = `${dest}.part`;
  try {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  } catch (e) {
    // Plan B: curl (viene con Windows 10 y con Linux/macOS).
    console.log(`   fetch falló (${e.message}); pruebo con curl`);
    const r = spawnSync('curl', ['-fL', '--retry', '3', '-o', tmp, url], { stdio: 'inherit' });
    if (r.status !== 0) fail(`No se pudo bajar ${url}`);
  }
  renameSync(tmp, dest);
}

// Baja (si hace falta) y verifica el SHA-256: si no coincide, el armado se corta.
async function fetchPiece(name, url, sha, file = basename(new URL(url).pathname)) {
  mkdirSync(CACHE, { recursive: true });
  const dest = join(CACHE, file);
  if (existsSync(dest) && (await sha256File(dest)) === sha) {
    lap(`${name}: en caché, SHA-256 ok`);
    return dest;
  }
  lap(`${name}: bajando ${url}`);
  await download(url, dest);
  const got = await sha256File(dest);
  if (got !== sha) {
    unlinkSync(dest);
    fail(
      `El SHA-256 de ${name} no coincide.\n  esperado: ${sha}\n  obtenido: ${got}\n  Archivo descartado. Si la versión cambió a propósito, actualizá deploy/installer/versions.json (cambio revisado).`,
    );
  }
  lap(`${name}: SHA-256 ok`);
  return dest;
}

// ---------------------------------------------------------------- lector mínimo de .zip (sin dependencias)
class ZipFile {
  constructor(path) {
    this.fd = openSync(path, 'r');
    const size = fstatSync(this.fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    readSync(this.fd, tail, 0, tailLen, size - tailLen);
    let e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (e < 0) fail(`${path} no es un zip válido`);
    const count = tail.readUInt16LE(e + 10);
    const cdSize = tail.readUInt32LE(e + 12);
    const cdOff = tail.readUInt32LE(e + 16);
    if (count === 0xffff || cdOff === 0xffffffff) fail(`${path}: zip64 no soportado por el armado`);
    const cd = Buffer.alloc(cdSize);
    readSync(this.fd, cd, 0, cdSize, cdOff);
    this.entries = new Map();
    let p = 0;
    while (p < cdSize && cd.readUInt32LE(p) === 0x02014b50) {
      const method = cd.readUInt16LE(p + 10);
      let csize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nlen = cd.readUInt16LE(p + 28),
        xlen = cd.readUInt16LE(p + 30),
        clen = cd.readUInt16LE(p + 32);
      let off = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nlen);
      // Campo extra zip64 (lo usan los .conda): reemplaza, en orden, los valores que valen 0xFFFFFFFF.
      for (let x = p + 46 + nlen, end = x + xlen; x + 4 <= end; ) {
        const id = cd.readUInt16LE(x),
          len = cd.readUInt16LE(x + 2);
        if (id === 1) {
          let q = x + 4;
          if (usize === 0xffffffff) {
            usize = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (csize === 0xffffffff) {
            csize = Number(cd.readBigUInt64LE(q));
            q += 8;
          }
          if (off === 0xffffffff) {
            off = Number(cd.readBigUInt64LE(q));
          }
        }
        x += 4 + len;
      }
      this.entries.set(name, { method, csize, usize, off });
      p += 46 + nlen + xlen + clen;
    }
  }
  names() {
    return [...this.entries.keys()];
  }
  read(name) {
    const en = this.entries.get(name);
    if (!en) fail(`Falta ${name} dentro del zip`);
    const h = Buffer.alloc(30);
    readSync(this.fd, h, 0, 30, en.off);
    const dataOff = en.off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const raw = Buffer.alloc(en.csize);
    if (en.csize) readSync(this.fd, raw, 0, en.csize, dataOff);
    if (en.method === 0) return raw;
    if (en.method === 8) return inflateRawSync(raw);
    fail(`Método de compresión ${en.method} no soportado (${name})`);
  }
  extract(name, dest) {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, this.read(name));
  }
  close() {
    closeSync(this.fd);
  }
}

// ---------------------------------------------------------------- staging
function rmrf(p) {
  rmSync(p, { recursive: true, force: true, maxRetries: 3 });
}
function sha256Buf(b) {
  return createHash('sha256').update(b).digest('hex');
}

// Programas de test, de interfaz gráfica y lenguajes que PostgreSQL no necesita en el kiosco.
const PG_EXCLUIR = [
  /^wx.*\.dll$/i,
  /^stackbuilder\.exe$/i,
  /^pg_regress/i,
  /^pg_isolation_regress/i,
  /^isolationtester/i,
  /^libpq_(pipeline|testclient|uri_regress)/i,
  /^test_cloexec/i,
  /^testplug/i,
  /^pgbench/i,
  /^pg_test_/i,
  /^ecpg/i,
  /^libecpg/i,
  /^libpgtypes/i,
  /\.lib$/i,
  /^pg_upgrade/i,
  /pl(python|perl|tcl)/i,
  /^(dummy_|test_|worker_spi|regress\.dll|injection_points|delay_execution)/i,
];
const PG_ROOTS = ['pgsql/bin/', 'pgsql/lib/', 'pgsql/share/'];

function buildPgsql(zipPath, vcDlls) {
  const dest = join(STAGING, 'pgsql');
  const z = new ZipFile(zipPath);
  let n = 0;
  for (const name of z.names()) {
    if (name.endsWith('/') || !PG_ROOTS.some((r) => name.startsWith(r))) continue;
    const rel = name.slice('pgsql/'.length);
    const file = rel.split('/').pop();
    if (!rel.startsWith('share/') && PG_EXCLUIR.some((rx) => rx.test(file))) continue;
    if (rel.startsWith('lib/pkgconfig/')) continue;
    z.extract(name, join(dest, rel));
    n++;
  }
  z.close();
  for (const exe of [
    'postgres.exe',
    'initdb.exe',
    'pg_ctl.exe',
    'pg_dump.exe',
    'pg_restore.exe',
    'psql.exe',
    'libpq.dll',
  ]) {
    if (!existsSync(join(dest, 'bin', exe)))
      fail(`Falta pgsql\\bin\\${exe} después de armar PostgreSQL`);
  }
  for (const [file, buf] of Object.entries(vcDlls)) writeFileSync(join(dest, 'bin', file), buf);
  lap(`pgsql: ${n} archivos + ${Object.keys(vcDlls).length} DLL de Visual C++`);
}

// El .conda es un zip que trae un pkg-*.tar.zst: se lee con zlib (Node 24 trae zstd).
function readVcRuntime(condaPath) {
  const v = versions.vcruntime;
  const z = new ZipFile(condaPath);
  const pkgName = z.names().find((x) => /^pkg-.*\.tar\.zst$/.test(x));
  if (!pkgName) fail('El .conda de vcruntime no trae pkg-*.tar.zst');
  const tar = zstdDecompressSync(z.read(pkgName));
  z.close();
  const out = {};
  for (let p = 0; p + 512 <= tar.length; ) {
    const hdr = tar.subarray(p, p + 512);
    if (hdr.every((b) => b === 0)) break;
    let name = hdr.toString('utf8', 0, 100).replace(/\0.*$/, '');
    const size = parseInt(hdr.toString('ascii', 124, 136).replace(/\0.*$/, '').trim() || '0', 8);
    const type = String.fromCharCode(hdr[156] || 48);
    const base = name.split('/').pop();
    if ((type === '0' || type === '\0') && v.archivos[base])
      out[base] = Buffer.from(tar.subarray(p + 512, p + 512 + size));
    p += 512 + Math.ceil(size / 512) * 512;
  }
  for (const [file, sha] of Object.entries(v.archivos)) {
    if (!out[file]) fail(`Falta ${file} en el runtime de Visual C++`);
    if (sha256Buf(out[file]) !== sha)
      fail(`El SHA-256 de ${file} (runtime de Visual C++) no coincide`);
  }
  return out;
}

// Los .map no se usan al correr: se sacan para achicar el instalador.
function pruneMaps(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) pruneMaps(p);
    else if (e.name.endsWith('.map')) unlinkSync(p);
  }
}

function buildProdModules() {
  // Copia aparte de los package.json y el lock: el monorepo de desarrollo no se toca.
  const tmp = join(SALIDA, 'prod-deps');
  rmrf(tmp);
  mkdirSync(tmp, { recursive: true });
  for (const f of ['package-lock.json', '.npmrc'])
    if (existsSync(join(RAIZ, f))) copyFileSync(join(RAIZ, f), join(tmp, f));
  // Solo la API y @kiosco/shared: la web ya viene compilada y no necesita sus paquetes en el kiosco.
  const rootPkg = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'));
  rootPkg.workspaces = ['apps/api', 'packages/*'];
  writeFileSync(join(tmp, 'package.json'), JSON.stringify(rootPkg, null, 2));
  for (const dir of [
    'apps/api',
    ...readdirSync(join(RAIZ, 'packages')).map((d) => `packages/${d}`),
  ]) {
    const pj = join(RAIZ, dir, 'package.json');
    if (existsSync(pj)) {
      mkdirSync(join(tmp, dir), { recursive: true });
      copyFileSync(pj, join(tmp, dir, 'package.json'));
    }
  }
  run(
    'npm',
    ['ci', '--omit=dev', '--ignore-scripts', '--os=win32', '--cpu=x64', '--no-audit', '--no-fund'],
    { cwd: tmp },
  );
  const nm = join(tmp, 'node_modules');
  rmrf(join(nm, '@kiosco')); // enlaces a las carpetas del monorepo: no hacen falta
  rmrf(join(nm, '.package-lock.json'));
  pruneMaps(nm);
  return nm;
}

async function main() {
  console.log(
    `Armando ${SALIDA_EXE} ${VERSION} (${ES_WINDOWS ? 'Windows' : 'Linux/macOS'})${SOLO_INNO ? ' [solo Inno]' : ''}${MIGRACION_ROTA ? ' [migración rota]' : ''}\n`,
  );
  if (SOLO_INNO) {
    if (!existsSync(join(STAGING, 'app')) || !existsSync(join(STAGING, 'scripts')))
      fail(
        '--solo-inno necesita el staging del armado normal (build/instalador/staging). Corré primero npm run instalador.',
      );
    await compilarInno();
    return;
  }
  // (a) piezas
  const p = {};
  p.node = await fetchPiece('Node.js', versions.node.url, versions.node.sha256);
  p.pg = await fetchPiece('PostgreSQL (EDB)', versions.postgresql.url, versions.postgresql.sha256);
  p.vc = await fetchPiece(
    'Runtime de Visual C++',
    versions.vcruntime.url,
    versions.vcruntime.sha256,
  );
  p.winsw = await fetchPiece('WinSW', versions.winsw.url, versions.winsw.sha256);
  p.age = await fetchPiece('age', versions.age.url, versions.age.sha256);
  const se = versions.prismaSchemaEngine;
  p.se = await fetchPiece(
    'Motor de migraciones de Prisma (.gz)',
    se.url,
    se.sha256Gz,
    'schema-engine.exe.gz',
  );
  const seExe = gunzipSync(readFileSync(p.se));
  if (sha256Buf(seExe) !== se.sha256)
    fail('El SHA-256 del motor de migraciones de Prisma (descomprimido) no coincide');

  // (b) compilar
  if (!args.has('--skip-build')) {
    if (!args.has('--skip-install')) {
      lap('npm ci');
      // El postinstall de la API corre "prisma generate", que pide DATABASE_URL aunque no se conecte.
      const env = {
        ...process.env,
        DATABASE_URL: process.env.DATABASE_URL || 'postgresql://build:build@localhost:5432/build',
      };
      run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: RAIZ, env });
    }
    lap('npm run build');
    run('npm', ['run', 'build'], { cwd: RAIZ });
  }
  for (const f of ['apps/api/dist/server.mjs', 'apps/web/dist/index.html']) {
    if (!existsSync(join(RAIZ, f))) fail(`Falta ${f}: corré el armado sin --skip-build`);
  }
  const faltan = [
    'db-setup',
    'db-grants',
    'seed-production',
    'seed-demo',
    'owner-reset',
    'backup-now',
    'backup-test-restore',
  ].filter((c) => !existsSync(join(RAIZ, 'apps/api/dist/cli', `${c}.mjs`)));
  if (faltan.length)
    console.warn(
      `\nAVISO: faltan en apps/api/dist/cli: ${faltan.map((x) => x + '.mjs').join(', ')} (los hace el agente backend). El instalador se arma igual, pero no va a poder preparar la base.\n`,
    );

  // (c) staging
  lap('armando staging');
  rmrf(STAGING);
  const app = join(STAGING, 'app');
  mkdirSync(app, { recursive: true });
  cpSync(join(RAIZ, 'apps/api/dist'), join(app, 'apps/api/dist'), { recursive: true });
  for (const f of ['schema.prisma'])
    cpSync(join(RAIZ, 'apps/api/prisma', f), join(app, 'apps/api/prisma', f));
  for (const d of ['migrations', 'sql'])
    cpSync(join(RAIZ, 'apps/api/prisma', d), join(app, 'apps/api/prisma', d), { recursive: true });
  copyFileSync(join(RAIZ, 'apps/api/prisma.config.ts'), join(app, 'apps/api/prisma.config.ts'));
  copyFileSync(join(RAIZ, 'apps/api/package.json'), join(app, 'apps/api/package.json'));
  copyFileSync(join(RAIZ, 'package.json'), join(app, 'package.json'));
  cpSync(join(RAIZ, 'apps/web/dist'), join(app, 'apps/web/dist'), { recursive: true });
  const nm = buildProdModules();
  cpSync(nm, join(app, 'node_modules'), { recursive: true });
  // npm deja dentro de cada workspace las versiones que chocan con las de la raíz (por ejemplo ipaddr.js 2.x de la API,
  // mientras express usa la 1.x en la raíz). Sin estas carpetas, la API carga la versión equivocada y no arranca.
  for (const ws of ['apps/api', 'packages/shared']) {
    const wsNm = join(dirname(nm), ws, 'node_modules');
    if (existsSync(wsNm)) cpSync(wsNm, join(app, ws, 'node_modules'), { recursive: true });
  }
  const enginesDir = join(app, 'node_modules/@prisma/engines');
  mkdirSync(enginesDir, { recursive: true });
  writeFileSync(join(enginesDir, 'schema-engine-windows.exe'), seExe);
  lap('app: listo');

  const nz = new ZipFile(p.node);
  nz.extract(`node-v${versions.node.version}-win-x64/node.exe`, join(STAGING, 'node/node.exe'));
  nz.close();
  buildPgsql(p.pg, readVcRuntime(p.vc));

  mkdirSync(join(STAGING, 'tools/winsw'), { recursive: true });
  copyFileSync(p.winsw, join(STAGING, 'tools/winsw/kiosco-api.exe'));
  const az = new ZipFile(p.age);
  for (const exe of ['age.exe', 'age-keygen.exe', 'age-inspect.exe']) {
    const n = az.names().find((x) => x.endsWith(`/${exe}`) || x === exe);
    if (!n) fail(`Falta ${exe} en el zip de age`);
    az.extract(n, join(STAGING, 'tools/age', exe));
  }
  az.close();

  // lanzador
  const launcher = join(AQUI, 'launcher');
  const exeLauncher = join(launcher, 'bin', 'Kiosco.exe');
  if (!existsSync(launcher)) fail('Falta deploy/installer/launcher (lo hace otro agente).');
  if (ES_WINDOWS)
    run('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(launcher, 'build.ps1'),
    ]);
  else if (spawnSync('which', ['mcs']).status === 0) run('bash', [join(launcher, 'build.sh')]);
  else if (!existsSync(exeLauncher))
    fail('No se puede compilar el lanzador (falta mcs) y no hay bin/Kiosco.exe.');
  else console.warn('AVISO: sin mcs; se usa el Kiosco.exe ya compilado.');
  if (!existsSync(exeLauncher)) fail('El lanzador no generó launcher/bin/Kiosco.exe.');
  mkdirSync(join(STAGING, 'launcher'), { recursive: true });
  copyFileSync(exeLauncher, join(STAGING, 'launcher/Kiosco.exe'));

  // scripts + piezas (versiones que los scripts verifican)
  cpSync(join(AQUI, 'scripts'), join(STAGING, 'scripts'), { recursive: true });
  writeFileSync(
    join(STAGING, 'scripts/piezas.json'),
    JSON.stringify(
      {
        version: VERSION,
        versionApp: VERSION_APP,
        node: versions.node.version,
        postgresql: versions.postgresql.version,
        pgMajor: Number(versions.postgresql.version.split('.')[0]),
        age: versions.age.version,
        winsw: versions.winsw.version,
      },
      null,
      2,
    ),
  );
  lap('staging: listo');
  if (args.has('--skip-iscc')) return;
  await compilarInno();
}

// Compila kiosco.iss con lo que haya en el staging. Con --version y --migracion-rota ajusta el staging solo para este
// armado y lo deja como estaba al terminar.
async function compilarInno() {
  const piezasPath = join(STAGING, 'scripts/piezas.json');
  const piezasOriginal = existsSync(piezasPath) ? readFileSync(piezasPath, 'utf8') : null;
  const rotaDir = join(
    STAGING,
    'app/apps/api/prisma/migrations/20991231000000_migracion_rota_de_prueba',
  );
  rmrf(rotaDir); // por si un armado anterior se cortó con la migración rota puesta
  try {
    if (piezasOriginal) {
      const j = JSON.parse(piezasOriginal);
      j.version = VERSION;
      writeFileSync(piezasPath, JSON.stringify(j, null, 2));
    }
    if (MIGRACION_ROTA) {
      mkdirSync(rotaDir, { recursive: true });
      writeFileSync(
        join(rotaDir, 'migration.sql'),
        '-- Migración de PRUEBA que falla a propósito (solo en KioscoSetup-rota.exe): división por cero.\nSELECT 1/0;\n',
      );
      lap('migración rota agregada al staging (solo para este armado)');
    }
    // (d) Inno Setup
    mkdirSync(join(SALIDA, 'out'), { recursive: true });
    copyFileSync(join(AQUI, 'kiosco.iss'), join(SALIDA, 'kiosco.iss'));
    rmrf(join(SALIDA, 'assets'));
    cpSync(join(AQUI, 'assets'), join(SALIDA, 'assets'), { recursive: true });
    const defs = [`/DKioscoVersion=${VERSION}`, '/DStagingDir=staging', '/DOutDir=out'];
    lap('compilando con Inno Setup (puede tardar varios minutos)');
    if (ES_WINDOWS) {
      const candidatos = [
        process.env.ISCC,
        'C:\\Program Files (x86)\\Inno Setup 7\\ISCC.exe',
        'C:\\Program Files\\Inno Setup 7\\ISCC.exe',
        process.env.LOCALAPPDATA &&
          join(process.env.LOCALAPPDATA, 'Programs', 'Inno Setup 7', 'ISCC.exe'),
      ].filter(Boolean);
      const iscc = candidatos.find((c) => existsSync(c));
      if (!iscc)
        fail(
          'No encontré ISCC.exe de Inno Setup 7. Instalalo o definí la variable ISCC con su ruta.',
        );
      run(iscc, [...defs, 'kiosco.iss'], { cwd: SALIDA });
    } else {
      // La carpeta montada la escribe el usuario del contenedor: se abre a todos.
      chmodSync(SALIDA, 0o777);
      chmodSync(join(SALIDA, 'out'), 0o777);
      run('docker', [
        'run',
        '--rm',
        ...(process.env.KIOSCO_DOCKER_OPTS || '').split(/\s+/).filter(Boolean),
        '-v',
        `${SALIDA}:/work`,
        versions.innoSetup.dockerImage,
        ...defs,
        'kiosco.iss',
      ]);
    }
    const exe = join(SALIDA, 'out', 'KioscoSetup.exe');
    if (!existsSync(exe)) fail('ISCC terminó pero no generó KioscoSetup.exe');
    const final = join(SALIDA, SALIDA_EXE);
    renameSync(exe, final);
    const hash = await sha256File(final);
    writeFileSync(
      join(SALIDA, SALIDA_EXE.replace(/\.exe$/, '.sha256')),
      `${hash}  ${SALIDA_EXE}\n`,
    );
    lap(`LISTO: ${final}`);
    console.log(
      `Tamaño: ${(statSync(final).size / 1048576).toFixed(1)} MB\nSHA-256: ${hash}\nTiempo total: ${((Date.now() - t0) / 60000).toFixed(1)} min`,
    );
  } finally {
    rmrf(rotaDir);
    if (piezasOriginal) writeFileSync(piezasPath, piezasOriginal);
  }
}

main().catch((e) => fail(e.stack || String(e)));
