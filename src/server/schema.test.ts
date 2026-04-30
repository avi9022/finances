import { describe, expect, it } from 'vitest';
import { parseSmsRequest, ALLOWED_SENDERS } from './schema.js';

describe('parseSmsRequest', () => {
  it('accepts a well-formed payload with ISO 8601 received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'קוד הזיהוי החד-פעמי שלך הוא 123456',
      received_at: '2026-04-30T14:32:11+03:00',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sender).toBe('Migdal');
    expect(result.value.body).toContain('123456');
    expect(result.value.received_at).toBeInstanceOf(Date);
  });

  it('accepts a numeric (epoch ms) received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'code 999',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.received_at.getTime()).toBe(1714476731000);
  });

  it('rejects unknown sender', () => {
    const result = parseSmsRequest({
      sender: 'Spammer',
      body: 'hi',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/sender/i);
  });

  it('rejects missing body', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(false);
  });

  it('rejects invalid received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'x',
      received_at: 'not-a-date',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/received_at/i);
  });

  it('rejects non-object input', () => {
    expect(parseSmsRequest(null).ok).toBe(false);
    expect(parseSmsRequest('string').ok).toBe(false);
    expect(parseSmsRequest(42).ok).toBe(false);
  });

  it('exposes the sender allowlist', () => {
    expect(ALLOWED_SENDERS).toContain('Hapoalim');
    expect(ALLOWED_SENDERS).toContain('Leumi');
    expect(ALLOWED_SENDERS).toContain('Migdal');
    expect(ALLOWED_SENDERS).toContain('Menora');
    expect(ALLOWED_SENDERS).toContain('Meitav');
    expect(ALLOWED_SENDERS).toContain('BTB');
  });
});
