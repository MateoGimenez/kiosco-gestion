// Etapa 8: copia de seguridad cifrada al cerrar la caja (plan 4.8, "Cómo probarlo" paso 4 y 11).
// Usa `age` y `pg_dump` REALES con las carpetas temporales y el par de claves de PRUEBA que arma playwright.config.ts
// (variables E2E_BACKUP_*; solo si hay AGE_BIN_DIR). Sin `age`, el spec se saltea (las copias quedan apagadas).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { users } from './credentials';
import { expect, test } from './fixtures';
import { closeOpenCashViaApi, loginAs } from './helpers';

const root = process.env.E2E_BACKUP_ROOT;
const ageDir = process.env.AGE_BIN_DIR;
const keyFile = process.env.E2E_BACKUP_KEY_FILE;
const enabled = !!root && !!ageDir && !!keyFile && existsSync(keyFile);

/** Todos los archivos de una carpeta (recursivo), con ruta relativa. */
async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else out.push(full.slice(base.length + 1));
  }
  return out.sort();
}

test.describe('copia cifrada al cerrar la caja', () => {
  test.skip(
    !enabled,
    'Sin AGE_BIN_DIR (age 1.3 o más nuevo) las copias quedan apagadas en los e2e.',
  );

  test.beforeAll(async () => {
    await closeOpenCashViaApi(users.owner());
  });
  test.afterAll(async () => {
    await closeOpenCashViaApi(users.owner());
  });

  test('el dueño cierra la caja, ve que la copia se guardó y en la carpeta solo hay archivos .age', async ({
    page,
  }) => {
    const copies = join(root!, 'copias');
    const before = new Set(await listFiles(copies));

    await loginAs(page, users.owner());
    // Sin pruebas de restauración hechas, el dueño ve la banda amarilla (H-87 a).
    await expect(
      page.getByRole('status', { name: 'Prueba de restauración pendiente' }),
    ).toBeVisible();

    await page.goto('/vender');
    await expect(
      page.getByRole('heading', { name: 'Abrí la caja para empezar a vender' }),
    ).toBeVisible();
    await page.getByRole('radio', { name: 'Mañana' }).check();
    await page.getByLabel('Efectivo inicial ($)').fill('1000');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Caja abierta · turno mañana/)).toBeVisible();

    await page.getByRole('button', { name: 'Cerrar caja' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cerrar la caja' })).toBeVisible();
    await page.getByLabel('Efectivo contado ($)').fill('1000');
    await page.getByRole('button', { name: 'Revisar y cerrar' }).click();
    await page
      .getByRole('dialog', { name: 'Confirmá lo que contaste' })
      .getByRole('button', { name: 'Sí, cerrar la caja' })
      .click();

    // El resultado de la copia aparece en la pantalla (la hace pg_dump + age de verdad: puede tardar unos segundos).
    await expect(page.getByText(/Copia de seguridad guardada en la PC/)).toBeVisible({
      timeout: 30_000,
    });

    // En la carpeta: una copia nueva "cierre" con extensión .dump.age y NINGÚN .dump ni adjunto en claro.
    const after = await listFiles(copies);
    const created = after.filter((f) => !before.has(f));
    const closing = created.filter((f) =>
      /^bases[\\/]kiosco_\d{8}-\d{6}_cierre\.dump\.age$/.test(f),
    );
    expect(closing, `archivos nuevos: ${created.join(', ')}`).toHaveLength(1);
    expect(after.filter((f) => /\.dump$/.test(f) || /\.partial$/.test(f))).toEqual([]);
    for (const file of after.filter((f) => !f.endsWith('CLAVE-PUBLICA.txt'))) {
      expect(file, file).toMatch(/\.age$/);
    }
    // Abierto "con el Bloc de notas" no se lee nada: empieza con la cabecera de age, no con PGDMP.
    const bytes = await readFile(join(copies, closing[0]!));
    expect(bytes.subarray(0, 21).toString('latin1')).toBe('age-encryption.org/v1');
    expect(bytes.toString('latin1')).not.toContain('PGDMP');
    // Y en la carpeta temporal no queda ningún volcado en claro.
    expect(await listFiles(join(root!, 'tmp'))).toEqual([]);

    // Con la clave privada de prueba se descifra y es un volcado de PostgreSQL (pg_restore --list lo lee).
    const work = await mkdtemp(join(tmpdir(), 'kiosco-e2e-restore-'));
    try {
      const plain = join(work, 'copia.dump');
      execFileSync(
        join(ageDir!, 'age'),
        ['--decrypt', '--identity', keyFile!, '--output', plain, join(copies, closing[0]!)],
        { stdio: 'ignore' },
      );
      expect((await readFile(plain)).subarray(0, 5).toString()).toBe('PGDMP');
      const list = execFileSync('pg_restore', ['--list', plain], { encoding: 'utf8' });
      expect(list).toContain('cash_sessions');
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  test('la pantalla Copias lista la copia cifrada; el dueño ve la banda de prueba pendiente y el encargado no', async ({
    page,
    newContext,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/copias');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Copias de seguridad' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Cifrado y prueba de restauración' }),
    ).toBeVisible();
    const list = page.getByRole('list', { name: 'Copias guardadas' });
    await expect(list).toContainText('Al cerrar la caja');
    await expect(
      page.getByRole('status', { name: 'Prueba de restauración pendiente' }),
    ).toBeVisible();

    const manager = await (await newContext()).newPage();
    await loginAs(manager, users.manager());
    await manager.goto('/copias');
    await expect(
      manager.getByRole('heading', { level: 1, name: 'Copias de seguridad' }),
    ).toBeVisible();
    await expect(
      manager.getByRole('status', { name: 'Prueba de restauración pendiente' }),
    ).toHaveCount(0);
  });
});
