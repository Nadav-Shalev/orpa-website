import { createHmac } from 'node:crypto';

// Test-only TOTP generator (RFC 6238 / RFC 4226, HMAC-SHA-1) playing the role of an
// authenticator app. Checked against the RFC 6238 test vectors in tests/unit/totp-helper.test.ts.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`Invalid base32 character: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** HOTP value for a raw key and counter. */
export function hotp(key: Buffer, counter: number, digits = 6): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', key).update(message).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** TOTP code for a raw key at a Unix time in seconds. */
export function totp(
  key: Buffer,
  unixSeconds = Date.now() / 1000,
  period = 30,
  digits = 6,
): string {
  return hotp(key, Math.floor(unixSeconds / period), digits);
}

/** Secret (raw key) from an `otpauth://totp/...?secret=BASE32...` URI. */
export function secretFromOtpauthUri(uri: string): Buffer {
  const secret = new URL(uri).searchParams.get('secret');
  if (!secret) throw new Error('otpauth URI has no secret');
  return base32Decode(secret);
}

/** Current TOTP code for an `otpauth://` URI (what an authenticator app would show). */
export function totpFromUri(uri: string, unixSeconds = Date.now() / 1000): string {
  return totp(secretFromOtpauthUri(uri), unixSeconds);
}
