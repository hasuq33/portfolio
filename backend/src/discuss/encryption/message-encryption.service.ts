import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface DiscussKeyRing {
  activeVersion: string;
  keys: Map<string, Buffer>;
}

export interface EncryptedMessagePayload {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

/**
 * Parses versioned base64 keys: "1:<base64>,2:<base64>".
 * Keys are never logged or returned to clients.
 */
export function parseDiscussEncryptionKeyRing(
  rawKeys: string,
  rawActiveVersion?: string,
): DiscussKeyRing {
  const keys = new Map<string, Buffer>();
  const entries = rawKeys
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!entries.length) {
    throw new Error('DISCUSS_ENCRYPTION_KEYS is required.');
  }

  for (const entry of entries) {
    const separator = entry.indexOf(':');
    if (separator <= 0) {
      throw new Error(
        'DISCUSS_ENCRYPTION_KEYS entries must use version:base64 format.',
      );
    }
    const version = entry.slice(0, separator);
    const encoded = entry.slice(separator + 1);
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(version)) {
      throw new Error('DISCUSS_ENCRYPTION_KEYS contains an invalid version.');
    }
    if (keys.has(version)) {
      throw new Error('DISCUSS_ENCRYPTION_KEYS contains duplicate versions.');
    }

    const value = encoded.replace(/=+$/, '');
    const decoded = Buffer.from(encoded, 'base64');
    if (
      decoded.length !== KEY_BYTES ||
      decoded.toString('base64').replace(/=+$/, '') !== value
    ) {
      throw new Error(
        `DISCUSS_ENCRYPTION_KEYS version ${version} must be a base64-encoded 32-byte key.`,
      );
    }
    keys.set(version, decoded);
  }

  const versions = [...keys.keys()];
  const requested = rawActiveVersion?.trim();
  let activeVersion = requested;
  if (!activeVersion) {
    if (versions.every((version) => /^\d+$/.test(version))) {
      activeVersion = versions.sort((a, b) => Number(b) - Number(a))[0];
    } else {
      throw new Error(
        'DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION is required for non-numeric key versions.',
      );
    }
  }
  if (!activeVersion || !keys.has(activeVersion)) {
    throw new Error(
      'DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION must reference a configured key.',
    );
  }

  return { activeVersion, keys };
}

@Injectable()
export class MessageEncryptionService {
  private keyRing?: DiscussKeyRing;

  constructor(private readonly config: ConfigService) {}

  encrypt(plaintext: string, aad: string): EncryptedMessagePayload {
    if (typeof plaintext !== 'string') {
      throw new InternalServerErrorException('Message content is invalid.');
    }
    const ring = this.getKeyRing();
    const key = ring.keys.get(ring.activeVersion)!;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return {
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      keyVersion: ring.activeVersion,
    };
  }

  decrypt(
    payload: {
      ciphertext: string;
      iv: string;
      authTag: string;
      keyVersion: string;
    },
    aad: string,
  ): string {
    const ring = this.getKeyRing();
    const key = ring.keys.get(payload.keyVersion);
    if (!key) {
      throw new ServiceUnavailableException(
        'The message encryption key required for this message is not configured.',
      );
    }
    try {
      const iv = Buffer.from(payload.iv, 'base64');
      const authTag = Buffer.from(payload.authTag, 'base64');
      const ciphertext = Buffer.from(payload.ciphertext, 'base64');
      if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
        throw new Error('Invalid encrypted payload.');
      }
      const decipher = createDecipheriv(ALGORITHM, key, iv, {
        authTagLength: AUTH_TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(authTag);
      return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new InternalServerErrorException(
        'The message failed its integrity check.',
      );
    }
  }

  buildAad(
    messageId: string,
    conversationId: string,
    senderId: string,
  ): string {
    return `discuss:message:v1:${messageId}:${conversationId}:${senderId}`;
  }

  /** Exposed for configuration tests; does not reveal key material. */
  isConfigured(): boolean {
    try {
      this.getKeyRing();
      return true;
    } catch {
      return false;
    }
  }

  private getKeyRing(): DiscussKeyRing {
    if (this.keyRing) return this.keyRing;
    const rawKeys = this.config.get<string>('DISCUSS_ENCRYPTION_KEYS');
    if (typeof rawKeys !== 'string' || !rawKeys.trim()) {
      throw new ServiceUnavailableException(
        'Discuss message encryption is not configured.',
      );
    }
    try {
      const ring = parseDiscussEncryptionKeyRing(
        rawKeys,
        this.config.get<string>('DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION'),
      );
      for (const secretName of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
        const secret = this.config.get<string>(secretName);
        if (secret) {
          const secretBytes = Buffer.from(secret, 'utf8');
          if (
            secretBytes.length >= KEY_BYTES &&
            [...ring.keys.values()].some((key) =>
              timingSafeEqual(key, secretBytes.subarray(0, KEY_BYTES)),
            )
          ) {
            throw new Error(
              'Discuss encryption keys must be separate from JWT secrets.',
            );
          }
        }
      }
      this.keyRing = ring;
      return ring;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Discuss message encryption configuration is invalid.';
      throw new ServiceUnavailableException(message);
    }
  }
}
