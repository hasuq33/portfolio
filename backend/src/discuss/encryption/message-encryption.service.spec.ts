import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  MessageEncryptionService,
  parseDiscussEncryptionKeyRing,
} from './message-encryption.service';

const key = (fill: number) => randomBytes(32).fill(fill).toString('base64');
const config = (values: Record<string, string | undefined>) =>
  ({
    get: (name: string) => values[name],
  }) as unknown as ConfigService;

const AAD = 'discuss:message:v1:msg-1:conv-1:sender-1';

describe('Discuss message encryption', () => {
  it('parses versioned keys and selects the highest numeric version by default', () => {
    const ring = parseDiscussEncryptionKeyRing(`1:${key(1)}, 2:${key(2)}`);
    expect(ring.activeVersion).toBe('2');
    expect([...ring.keys.keys()].sort()).toEqual(['1', '2']);
    expect(ring.keys.get('1')).toHaveLength(32);
  });

  it('honours an explicit active key version and rejects invalid key rings', () => {
    const ring = parseDiscussEncryptionKeyRing(`1:${key(1)},2:${key(2)}`, '1');
    expect(ring.activeVersion).toBe('1');
    expect(() => parseDiscussEncryptionKeyRing('')).toThrow(
      'DISCUSS_ENCRYPTION_KEYS is required.',
    );
    expect(() => parseDiscussEncryptionKeyRing('missing-separator')).toThrow(
      'version:base64',
    );
    expect(() =>
      parseDiscussEncryptionKeyRing(`1:${key(1)},1:${key(2)}`),
    ).toThrow('duplicate versions');
    expect(() =>
      parseDiscussEncryptionKeyRing(`1:${key(1).slice(0, 20)}`),
    ).toThrow('base64-encoded 32-byte key');
    expect(() =>
      parseDiscussEncryptionKeyRing(`a:${key(1)},b:${key(2)}`),
    ).toThrow('DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION is required');
    expect(() => parseDiscussEncryptionKeyRing(`1:${key(1)}`, '2')).toThrow(
      'must reference a configured key',
    );
  });

  it('encrypts with AES-256-GCM using a fresh 12-byte IV for every message', () => {
    const service = new MessageEncryptionService(
      config({
        DISCUSS_ENCRYPTION_KEYS: `1:${key(1)}`,
        JWT_ACCESS_SECRET: 'a'.repeat(48),
        JWT_REFRESH_SECRET: 'b'.repeat(48),
      }),
    );
    expect(service.isConfigured()).toBe(true);
    const first = service.encrypt('Hello team', AAD);
    const second = service.encrypt('Hello team', AAD);
    expect(first.keyVersion).toBe('1');
    expect(Buffer.from(first.iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(first.authTag, 'base64')).toHaveLength(16);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.ciphertext).not.toContain('Hello');
    expect(service.decrypt(first, AAD)).toBe('Hello team');
    expect(service.decrypt(second, AAD)).toBe('Hello team');
  });

  it('fails closed when the ciphertext, tag, IV or AAD is tampered with', () => {
    const service = new MessageEncryptionService(
      config({ DISCUSS_ENCRYPTION_KEYS: `1:${key(1)}` }),
    );
    const payload = service.encrypt('Sensitive text', AAD);
    const flip = (value: string) => {
      const bytes = Buffer.from(value, 'base64');
      bytes[0] ^= 0xff;
      return bytes.toString('base64');
    };
    expect(() =>
      service.decrypt({ ...payload, authTag: flip(payload.authTag) }, AAD),
    ).toThrow(InternalServerErrorException);
    expect(() =>
      service.decrypt(
        { ...payload, ciphertext: flip(payload.ciphertext) },
        AAD,
      ),
    ).toThrow(InternalServerErrorException);
    expect(() =>
      service.decrypt(
        { ...payload, iv: Buffer.alloc(8).toString('base64') },
        AAD,
      ),
    ).toThrow(InternalServerErrorException);
    expect(() =>
      service.decrypt(payload, 'discuss:message:v1:msg-2:conv-1:sender-1'),
    ).toThrow(InternalServerErrorException);
  });

  it('fails closed when keys are missing, rotated away or reused from JWT secrets', () => {
    const unconfigured = new MessageEncryptionService(config({}));
    expect(unconfigured.isConfigured()).toBe(false);
    expect(() => unconfigured.encrypt('x', AAD)).toThrow(
      ServiceUnavailableException,
    );

    const rotated = new MessageEncryptionService(
      config({
        DISCUSS_ENCRYPTION_KEYS: `1:${key(1)},2:${key(2)}`,
        DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION: '1',
      }),
    );
    const oldPayload = rotated.encrypt('Old key message', AAD);

    const next = new MessageEncryptionService(
      config({
        DISCUSS_ENCRYPTION_KEYS: `1:${key(1)},2:${key(2)}`,
        DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION: '2',
      }),
    );
    expect(next.decrypt(oldPayload, AAD)).toBe('Old key message');
    const newPayload = next.encrypt('New key message', AAD);
    expect(newPayload.keyVersion).toBe('2');
    expect(next.decrypt(newPayload, AAD)).toBe('New key message');

    const withoutOldKey = new MessageEncryptionService(
      config({ DISCUSS_ENCRYPTION_KEYS: `2:${key(2)}` }),
    );
    expect(() => withoutOldKey.decrypt(oldPayload, AAD)).toThrow(
      ServiceUnavailableException,
    );

    const jwtSecret = 'j'.repeat(32);
    const reused = new MessageEncryptionService(
      config({
        DISCUSS_ENCRYPTION_KEYS: `1:${Buffer.from(jwtSecret, 'utf8').toString('base64')}`,
        JWT_ACCESS_SECRET: jwtSecret,
      }),
    );
    expect(() => reused.encrypt('x', AAD)).toThrow(
      'must be separate from JWT secrets',
    );
  });

  it('uses stable, metadata-bound AAD', () => {
    const service = new MessageEncryptionService(
      config({ DISCUSS_ENCRYPTION_KEYS: `1:${key(1)}` }),
    );
    expect(service.buildAad('m', 'c', 's')).toBe('discuss:message:v1:m:c:s');
  });
});
