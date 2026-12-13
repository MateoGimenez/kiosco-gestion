// Etapa 8: menú "Sistema" por rol (plan 4.8; ADR de la interfaz). El dueño ve Copias, Auditoría, Usuarios y Configuración;
// el encargado, solo Copias; el empleado, ningún menú. Usuarios y Configuración ya no están sueltos en la barra principal.
// Los permisos reales son del backend: acá también se prueba que cada ruta le dice "no tenés permiso" a quien no corresponde.
import type { Page } from '@playwright/test';
import { users } from './credentials';
import { expect, test } from './fixtures';
import { loginAs } from './helpers';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Principal' });
const systemButton = (page: Page) => nav(page).getByRole('button', { name: /Sistema/ });

test.describe('menú Sistema por rol', () => {
  test('el dueño ve las cuatro opciones, navega a cada una y Escape cierra el menú', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    // Usuarios y Configuración ya no están sueltos en la barra.
    await expect(nav(page).getByRole('link', { name: 'Usuarios' })).toHaveCount(0);
    await expect(nav(page).getByRole('link', { name: 'Configuración' })).toHaveCount(0);

    await expect(systemButton(page)).toHaveAttribute('aria-expanded', 'false');
    await systemButton(page).click();
    await expect(systemButton(page)).toHaveAttribute('aria-expanded', 'true');
    const links = page.getByRole('link', { name: /^(Copias|Auditoría|Usuarios|Configuración)$/ });
    await expect(links).toHaveText(['Copias', 'Auditoría', 'Usuarios', 'Configuración']);

    // Escape lo cierra y devuelve el foco al botón.
    await page.keyboard.press('Escape');
    await expect(systemButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(systemButton(page)).toBeFocused();

    const targets: [string, RegExp, string][] = [
      ['Copias', /\/copias$/, 'Copias de seguridad'],
      ['Auditoría', /\/auditoria$/, 'Auditoría'],
      ['Usuarios', /\/usuarios$/, 'Usuarios'],
      ['Configuración', /\/configuracion$/, 'Configuración'],
    ];
    for (const [label, url, heading] of targets) {
      await systemButton(page).click();
      await page.getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      // Al navegar el menú queda cerrado y el botón marca que estamos en una pantalla de Sistema.
      await expect(systemButton(page)).toHaveAttribute('aria-expanded', 'false');
    }
  });

  test('el encargado ve solo Copias; Auditoría, Usuarios y Configuración le dicen que no tiene permiso', async ({
    page,
  }) => {
    await loginAs(page, users.manager());
    await systemButton(page).click();
    await expect(page.getByRole('link', { name: 'Copias', exact: true })).toBeVisible();
    for (const label of ['Auditoría', 'Usuarios', 'Configuración']) {
      await expect(page.getByRole('link', { name: label, exact: true })).toHaveCount(0);
    }
    await page.getByRole('link', { name: 'Copias', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Copias de seguridad' }),
    ).toBeVisible();

    for (const path of ['/auditoria', '/usuarios', '/configuracion']) {
      await page.goto(path);
      await expect(page.getByText('No tenés permiso para ver esta pantalla')).toBeVisible();
    }
  });

  test('el empleado no ve el menú Sistema y ninguna de sus pantallas le abre', async ({ page }) => {
    await loginAs(page, users.employee());
    await expect(nav(page)).toBeVisible();
    await expect(systemButton(page)).toHaveCount(0);
    for (const path of ['/copias', '/auditoria', '/usuarios', '/configuracion']) {
      await page.goto(path);
      await expect(page.getByText('No tenés permiso para ver esta pantalla')).toBeVisible();
    }
  });
});
