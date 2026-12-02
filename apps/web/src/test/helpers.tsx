// Ayudas para los tests de pantallas: API simulada y render de la app completa.
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { AuthProvider } from '../lib/AuthProvider';
import { appRoutes } from '../router';

export interface MockReply {
  status?: number;
  body?: unknown;
  /** Encabezados extra de la respuesta (por ejemplo, `Content-Disposition` de un Excel). */
  headers?: Record<string, string>;
}
export type MockHandler = (init: RequestInit | undefined) => MockReply;

/** Reemplaza fetch: cada clave es "MÉTODO /ruta" (con o sin query). Lo que no está responde 404. */
export function mockApi(handlers: Record<string, MockHandler>) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${(init?.method ?? 'GET').toUpperCase()} ${String(input)}`;
    // Si no hay una clave exacta, se prueba sin la query ("GET /api/products?page=1" -> "GET /api/products").
    const handler = handlers[key] ?? handlers[key.split('?')[0] ?? key];
    const reply = handler?.(init) ?? {
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'No existe.' } },
    };
    const status = reply.status ?? 200;
    return Promise.resolve(
      status === 204
        ? new Response(null, { status })
        : new Response(JSON.stringify(reply.body ?? {}), {
            status,
            headers: { 'Content-Type': 'application/json', ...reply.headers },
          }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const UNAUTHENTICATED: MockReply = {
  status: 401,
  body: { error: { code: 'UNAUTHENTICATED', message: 'Tenés que entrar para continuar.' } },
};

export function sessionReply(
  role: 'OWNER' | 'MANAGER' | 'EMPLOYEE',
  access = 'LOCAL',
  mustChangePassword = false,
): MockReply {
  return {
    body: {
      user: { id: 1, username: 'maria', fullName: 'María Gómez', role, mustChangePassword },
      access,
      expiresAt: '2026-11-19T10:30:00.000Z',
    },
  };
}

export function renderApp(path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { queryClient, router };
}
