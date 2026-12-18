// Captura las dos primeras pantallas del asistente de primer uso con Edge (Playwright) SIN completarlo.
// La tercera (clave de las copias) no se captura a propósito: muestra una clave privada.
// Uso: node captura-asistente.mjs <url> <carpeta de salida> <prefijo>
// Necesita "playwright-core" instalado en la carpeta desde donde se corre (lo hace run-ci.ps1). Nunca falla el proceso.
import { chromium } from 'playwright-core';
import { join } from 'node:path';

const [url, salida, prefijo = 'asistente'] = process.argv.slice(2);
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('[name="storeName"]', { timeout: 30000 });
  await page.screenshot({ path: join(salida, `${prefijo}-paso1-datos.png`) });
  console.log('paso1 ok');
  await page.fill('[name="storeName"]', 'Kiosco de prueba');
  await page.fill('[name="fullName"]', 'Persona de prueba');
  await page.fill('[name="username"]', 'prueba-asistente');
  await page.fill('[name="password"]', 'ClaveDePrueba-12345');
  await page.fill('[name="repeat"]', 'ClaveDePrueba-12345');
  await page.press('[name="repeat"]', 'Enter');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(salida, `${prefijo}-paso2-copias.png`) });
  console.log('paso2 ok');
} catch (e) {
  console.log('error: ' + (e && e.message ? e.message.split('\n')[0] : e));
} finally {
  if (browser) await browser.close().catch(() => {});
}
process.exit(0);
