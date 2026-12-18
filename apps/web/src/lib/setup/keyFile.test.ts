import { describe, expect, it } from 'vitest';
import { groupKey, keyFileContent } from './keyFile';

const KEY = 'AGE-SECRET-KEY-PQ-1QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7LQPZRY9X8GF2TVDW0S3JN54KHCE';

describe('clave de las copias', () => {
  it('se muestra en bloques de 4 y los últimos 6 quedan aparte', () => {
    const { prefix, head, tail } = groupKey(KEY, 6);
    expect(`${prefix}${head}${tail}`.replace(/ /g, '')).toBe(KEY);
    expect(prefix).toBe('AGE-SECRET-KEY-PQ-1');
    expect(head.startsWith('QPZR Y9X8 GF2T')).toBe(true);
    expect(tail.replace(/ /g, '')).toBe(KEY.slice(-6));
    expect(tail.startsWith(' ')).toBe(false);
  });

  it('el archivo lleva la clave exacta en una línea, sin espacios', () => {
    const text = keyFileContent(
      { storeName: 'Kiosco', createdAt: '2026-12-18T15:00:00.000Z', publicKeyTail: 'abcd1234' },
      KEY,
    );
    expect(text.split('\r\n')).toContain(KEY);
  });
});
