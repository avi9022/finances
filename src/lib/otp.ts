/**
 * Extract an OTP code from an SMS body using a regex with capture group 1 = digits.
 * Returns null if the regex doesn't match or has no capture group.
 */
export function extractOtp(body: string, pattern: RegExp): string | null {
  const match = body.match(pattern);
  if (!match || typeof match[1] !== 'string') return null;
  return match[1];
}
