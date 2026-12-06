import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_GROUPS,
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_TYPES,
  AUDIT_RECORD_SEARCH_TYPES,
  AuditLogListQuerySchema,
} from '.';

describe('listas de auditoría (copias-y-auditoria.md 6.3 caso 15)', () => {
  it('toda acción tiene nombre y grupo', () => {
    for (const action of Object.values(AUDIT_ACTIONS)) {
      const entry = AUDIT_ACTION_LABELS[action];
      expect(entry.label.length).toBeGreaterThan(3);
      expect(AUDIT_ACTION_GROUPS).toContain(entry.group);
    }
    expect(Object.keys(AUDIT_ACTION_LABELS).sort()).toEqual(Object.values(AUDIT_ACTIONS).sort());
  });
  it('los tipos de "buscar un registro" son un subconjunto de AUDIT_ENTITY_TYPES', () => {
    for (const t of AUDIT_RECORD_SEARCH_TYPES) expect(AUDIT_ENTITY_TYPES).toContain(t.entityType);
  });
  it('PRODUCT_IMPORT existe', () => {
    expect(AUDIT_ACTIONS.PRODUCT_IMPORT).toBe('PRODUCT_IMPORT');
  });
});

describe('AuditLogListQuerySchema (caso 7)', () => {
  const ok = (q: Record<string, string>) => AuditLogListQuerySchema.safeParse(q).success;
  it('acepta los filtros válidos y combinados', () => {
    expect(ok({})).toBe(true);
    expect(ok({ from: '2026-12-01', to: '2026-12-07', userId: '3', action: 'LOGIN' })).toBe(true);
    expect(ok({ entityType: 'Sale', entityId: '1532' })).toBe(true);
    expect(ok({ channel: 'SCRIPT' })).toBe(true);
  });
  it('rechaza lo inválido', () => {
    expect(ok({ from: '2026-12-01' })).toBe(false);
    expect(ok({ from: '2026-12-05', to: '2026-12-01' })).toBe(false);
    expect(ok({ from: '2025-01-01', to: '2026-01-03' })).toBe(false); // 368 días
    expect(ok({ pageSize: '101' })).toBe(false);
    expect(ok({ action: 'NO_EXISTE' })).toBe(false);
    expect(ok({ channel: 'WIFI' })).toBe(false);
    expect(ok({ entityType: 'Nada' })).toBe(false);
    expect(ok({ entityId: '1532' })).toBe(false); // sin entityType
    expect(ok({ entityType: 'Sale', entityId: 'abc' })).toBe(false);
    expect(ok({ entityType: 'Sale', entityId: '0' })).toBe(false);
    expect(ok({ otro: '1' })).toBe(false);
  });
  it('367 días son demasiados y 366 entran', () => {
    expect(ok({ from: '2025-12-01', to: '2026-11-30' })).toBe(true); // 365
    expect(ok({ from: '2025-12-01', to: '2026-12-01' })).toBe(true); // 366
    expect(ok({ from: '2025-12-01', to: '2026-12-02' })).toBe(false); // 367
  });
});
