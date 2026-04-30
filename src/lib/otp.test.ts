import { describe, expect, it } from 'vitest';
import { extractOtp } from './otp.js';

describe('extractOtp', () => {
  it('captures a 6-digit code from a Hebrew SMS', () => {
    const otp = extractOtp('קוד הזיהוי החד-פעמי שלך הוא 123456', /\b(\d{4,8})\b/);
    expect(otp).toBe('123456');
  });

  it('captures a 4-digit code', () => {
    const otp = extractOtp('Your code: 9876', /\b(\d{4,8})\b/);
    expect(otp).toBe('9876');
  });

  it('returns null when no digits match', () => {
    const otp = extractOtp('No code in this message', /\b(\d{4,8})\b/);
    expect(otp).toBeNull();
  });

  it('returns null when match has no capture group', () => {
    // Pattern matches but doesn't capture — should return null defensively.
    const otp = extractOtp('code 1234', /\d{4,8}/);
    expect(otp).toBeNull();
  });

  it('returns the first match when multiple numbers present', () => {
    const otp = extractOtp('Confirmation 555: code 4242', /\b(\d{4,8})\b/);
    expect(otp).toBe('4242');
    // Note: 555 is 3 digits so it doesn't match \d{4,8}; 4242 is the first 4+ digit number.
  });
});
