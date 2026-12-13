// La API sirve las pantallas compiladas en producción (ADR 001 punto 4, ADR 006 sección 5): mismo puerto, con
// "fallback" a index.html para las rutas del frontend y sin tocar nada de /api.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_HOST, buildTestApp } from './helpers';

let dir: string;
let app: ReturnType<typeof buildTestApp>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kiosco-web-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>Kiosco</title>');
  await writeFile(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  await writeFile(join(dir, 'favicon.svg'), '<svg/>');
  await writeFile(join(dir, '.secreto'), 'no se sirve');
  app = buildTestApp('local', { webDir: dir });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const get = (path: string) => request(app).get(path).set('Host', LOCAL_HOST);

describe('pantallas compiladas', () => {
  it('la raíz y las rutas del frontend devuelven index.html (sin guardarlo en cachés)', async () => {
    for (const path of ['/', '/ventas/nueva', '/productos/12']) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.text).toContain('<title>Kiosco</title>');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('un archivo estático que no existe (/assets/viejo.js, .css, .png, .map) es 404, no index.html con 200', async () => {
    for (const path of ['/assets/viejo.js', '/assets/otro/x.css', '/imagen.png', '/app.js.map']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(res.text, path).not.toContain('<title>Kiosco</title>');
    }
    // Una ruta de pantalla con punto en el medio de un número o nombre sin extensión de archivo sigue siendo pantalla.
    expect((await get('/productos/12')).status).toBe(200);
  });

  it('solo /api y /api/... son la API: /apiary y /api-docs son pantallas del frontend', async () => {
    for (const path of ['/apiary', '/api-docs']) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.text).toContain('<title>Kiosco</title>');
    }
    const api = await get('/api');
    expect(api.status).toBe(404);
    expect(api.headers['content-type']).toMatch(/json/);
    expect((await get('/api/')).status).toBe(404);
  });

  it('los archivos con huella se pueden guardar un año; los demás se revalidan', async () => {
    const asset = await get('/assets/app-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toContain('immutable');
    const icon = await get('/favicon.svg');
    expect(icon.status).toBe(200);
    expect(icon.headers['cache-control']).toBe('no-cache');
  });

  it('/api sigue siendo JSON: una ruta que no existe es 404 JSON, nunca index.html', async () => {
    const res = await get('/api/no-existe');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.headers['content-type']).toMatch(/json/);
  });

  it('no sirve archivos que empiezan con punto, ni sale de la carpeta', async () => {
    expect((await get('/.secreto')).text).not.toContain('no se sirve');
    const traversal = await get('/..%2f..%2fetc%2fpasswd');
    expect(traversal.text).not.toContain('root:');
  });

  it('solo GET y HEAD: un POST a una pantalla no devuelve index.html', async () => {
    const res = await request(app)
      .post('/ventas/nueva')
      .set('Host', LOCAL_HOST)
      .set('X-Kiosco', '1')
      .set('Origin', `http://${LOCAL_HOST}`)
      .send({});
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('<title>Kiosco</title>');
    expect((await request(app).head('/').set('Host', LOCAL_HOST)).status).toBe(200);
  });

  it('el control de Host sigue valiendo para las pantallas', async () => {
    const res = await request(app).get('/').set('Host', 'otro.sitio.com');
    expect(res.status).toBe(403);
  });

  it('sin webDir (desarrollo y tests) no se sirve nada', async () => {
    const plain = buildTestApp('local');
    const res = await request(plain).get('/').set('Host', LOCAL_HOST);
    expect(res.status).toBe(404);
  });
});
