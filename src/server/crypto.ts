import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from './config';
import { ApiError } from './errors';

/**
 * Encryption for secrets that must be read back later (authenticator secrets, an organization's
 * own mail or WhatsApp credentials). AES-256-GCM with a key derived from APP_SECRET.
 *
 * Without APP_SECRET a production server refuses to store such secrets at all; development and
 * tests fall back to a fixed, public key so the features can be tried — that protects nothing.
 */
const DEV_KEY = 'workforce-development-only-key';

export function secretStorageAvailable(): boolean {
  return Boolean(config.appSecret) || !config.isProduction;
}

function key(): Buffer {
  const secret = config.appSecret || (config.isProduction ? '' : DEV_KEY);
  if (!secret) {
    throw new ApiError(503, 'secret_storage_off', 'This server has no APP_SECRET set, so it cannot store secrets safely. Ask the person who runs the server to set it.');
  }
  return createHash('sha256').update(`workforce:v1:${secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}

/** Returns null when the value cannot be read (wrong or changed APP_SECRET, damaged data). */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [version, iv, tag, body] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !body) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
