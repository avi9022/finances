import { describe, expect, it } from 'vitest';
import { parseSmsRequest, ALLOWED_SENDER_PREFIXES } from './schema.js';

describe('parseSmsRequest', () => {
  it('accepts a well-formed payload', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'קוד הזיהוי החד-פעמי שלך הוא 123456',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sender).toBe('Migdal');
    expect(result.value.body).toContain('123456');
  });

  it('accepts senders with suffix variants like BTB-Israel', () => {
    const result = parseSmsRequest({
      sender: 'BTB-Israel',
      body: 'code 999999',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sender).toBe('BTB-Israel');
  });

  it('matches sender prefix case-insensitively', () => {
    const result = parseSmsRequest({
      sender: 'migdal-mivtachim',
      body: 'code 999999',
    });
    expect(result.ok).toBe(true);
  });

  it('ignores extra fields the forwarder may send', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'code 999',
      received_at: 'whatever',
      sim_slot: 1,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects unknown sender', () => {
    const result = parseSmsRequest({
      sender: 'Spammer',
      body: 'hi',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/sender/i);
  });

  it('rejects missing body', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects empty body', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: '',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects non-object input', () => {
    expect(parseSmsRequest(null).ok).toBe(false);
    expect(parseSmsRequest('string').ok).toBe(false);
    expect(parseSmsRequest(42).ok).toBe(false);
  });

  it('exposes the sender allowlist', () => {
    expect(ALLOWED_SENDER_PREFIXES).toContain('Hapoalim');
    expect(ALLOWED_SENDER_PREFIXES).toContain('Leumi');
    expect(ALLOWED_SENDER_PREFIXES).toContain('Migdal');
    expect(ALLOWED_SENDER_PREFIXES).toContain('Menora');
    expect(ALLOWED_SENDER_PREFIXES).toContain('Meitav');
    expect(ALLOWED_SENDER_PREFIXES).toContain('BTB');
  });
});
