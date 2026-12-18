// Verificador SCRAM-SHA-256 de PostgreSQL calculado en Node (RFC 5802 / RFC 7677), para `ALTER ROLE ... PASSWORD '<verificador>'`.
// Así la contraseña en claro nunca viaja a PostgreSQL: ni en una sentencia, ni en el registro, ni en un argumento.
// Formato: SCRAM-SHA-256$<iteraciones>:<sal en base64>$<StoredKey en base64>:<ServerKey en base64>
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

export const SCRAM_ITERATIONS = 4096;

const hmac = (key: Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest();

/**
 * Calcula el verificador. La contraseña se normaliza (NFKC) como pide SASLprep para el caso común; las claves del
 * instalador son base64url (ASCII), así que no cambian.
 */
export function scramSha256Verifier(
  password: string,
  salt: Buffer = randomBytes(16),
  iterations: number = SCRAM_ITERATIONS,
): string {
  const salted = pbkdf2Sync(
    Buffer.from(password.normalize('NFKC'), 'utf8'),
    salt,
    iterations,
    32,
    'sha256',
  );
  const clientKey = hmac(salted, 'Client Key');
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = hmac(salted, 'Server Key');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}
