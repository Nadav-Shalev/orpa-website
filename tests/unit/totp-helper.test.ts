import { describe, expect, it } from 'vitest';

import { base32Decode, totp, totpFromUri } from '../support/totp';

// The test-only authenticator must be correct, or the auth tests would prove nothing.
// RFC 6238 Appendix B (SHA-1, 8 digits, key "12345678901234567890").
const rfcKey = Buffer.from('12345678901234567890', 'ascii');

describe('test TOTP helper (RFC 6238)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('time %i → %s', (time, expected) => {
    expect(totp(rfcKey, time, 30, 8)).toBe(expected);
  });

  it('decodes base32 secrets like authenticator apps do', () => {
    // "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" is the base32 form of the RFC key.
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(rfcKey);
    const uri = 'otpauth://totp/x:y?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=x';
    expect(totpFromUri(uri, 59)).toBe('287082');
  });
});
