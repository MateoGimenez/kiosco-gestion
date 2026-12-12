// Las listas de auditoría de `shared` tienen que cubrir todo lo que escribe la API (copias-y-auditoria.md 4.2.1):
// así el filtro del visor nunca deja afuera un tipo de acción ni de registro.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, AUDIT_ACTION_LABELS, AUDIT_ENTITY_TYPES } from '@kiosco/shared';
import { sanitizeAuditDetails } from '../src/modules/audit-logs/audit-logs.service';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (entry === 'generated') return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

const SRC = join(__dirname, '../src');
const code = sourceFiles(SRC)
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

describe('toda auditoría usa una acción y un tipo de la lista', () => {
  it('las acciones escritas como texto están en AUDIT_ACTIONS (y tienen nombre en español)', () => {
    const used = new Set<string>();
    for (const m of code.matchAll(/action:\s*'([A-Z_]+)'/g)) used.add(m[1]!);
    // CASH_MOVEMENT_IN/OUT y SUPPLIER_* se arman con un condicional: se listan a mano.
    for (const m of code.matchAll(
      /'(CASH_MOVEMENT_(?:IN|OUT)|SUPPLIER_OPENING_BALANCE|SUPPLIER_ACCOUNT_ADJUST)'/g,
    )) {
      used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(30);
    for (const action of used) {
      expect(Object.values(AUDIT_ACTIONS), action).toContain(action);
      expect(AUDIT_ACTION_LABELS[action as keyof typeof AUDIT_ACTION_LABELS], action).toBeDefined();
    }
  });

  it('los tipos de registro escritos como texto están en AUDIT_ENTITY_TYPES', () => {
    const used = new Set<string>();
    for (const m of code.matchAll(/entityType:\s*'([A-Za-z]+)'/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(10);
    for (const type of used) {
      if (type === 'entityType') continue; // un nombre de campo, no un valor
      expect(AUDIT_ENTITY_TYPES as readonly string[], type).toContain(type);
    }
  });
});

describe('sanitizeAuditDetails (4.4, caso 6)', () => {
  it('saca contraseñas, hashes, tokens, secretos y cookies, en cualquier nivel', () => {
    const out = sanitizeAuditDetails({
      passwordHash: 'x',
      nested: { token: 'y', ok: 1, deeper: [{ Cookie: 'c', keep: true }] },
      previewHash: 'abc',
      fileSha256: 'def',
      clientSecret: 's',
      requestHash: 'h',
    });
    expect(out).toEqual({
      nested: { ok: 1, deeper: [{ keep: true }] },
      previewHash: 'abc',
      fileSha256: 'def',
    });
  });

  it('deja ver mustChangePassword (un sí/no, no un secreto) y sigue ocultando lo sensible', () => {
    const out = sanitizeAuditDetails({
      mustChangePassword: true,
      after: { mustChangePassword: false, passwordHash: 'x', token: 't', ownerPassword: 'p' },
      tokenVersion: 3,
      apiToken: 'a',
      sessionCookie: 'c',
      client_secret: 's',
      'set-cookie': 'c',
    });
    expect(out).toEqual({
      mustChangePassword: true,
      after: { mustChangePassword: false },
    });
  });

  it('deja los valores simples y los vacíos como están', () => {
    expect(sanitizeAuditDetails(null)).toBeNull();
    expect(sanitizeAuditDetails({})).toEqual({});
    expect(sanitizeAuditDetails({ amount: '10.00', list: [1, 2] })).toEqual({
      amount: '10.00',
      list: [1, 2],
    });
  });
});
