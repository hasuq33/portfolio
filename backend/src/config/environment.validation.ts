import { durationToMilliseconds } from '../auth/auth.constants';
import { parseDiscussEncryptionKeyRing } from '../discuss/encryption/message-encryption.service';
import 'dotenv';

export function validateEnvironment(config: Record<string, unknown>) {
  const accessSecret = requiredString(config, 'JWT_ACCESS_SECRET');
  const refreshSecret = requiredString(config, 'JWT_REFRESH_SECRET');
  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error(
      'JWT access and refresh secrets must each be at least 32 characters.',
    );
  }
  if (accessSecret === refreshSecret) {
    throw new Error(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.',
    );
  }

  requiredString(config, 'MONGODB_URI');
  requiredString(config, 'ALLOWED_URL');
  for (const [name, fallback] of [
    ['JWT_ACCESS_EXPIRES_IN', '10m'],
    ['JWT_REFRESH_EXPIRES_IN', '12h'],
    ['JWT_REMEMBER_REFRESH_EXPIRES_IN', '30d'],
  ] as const) {
    durationToMilliseconds(String(config[name] ?? fallback));
  }

  const resetMinutes = Number(config.PASSWORD_RESET_EXPIRES_MINUTES ?? 30);
  if (
    !Number.isInteger(resetMinutes) ||
    resetMinutes < 5 ||
    resetMinutes > 1440
  ) {
    throw new Error(
      'PASSWORD_RESET_EXPIRES_MINUTES must be between 5 and 1440.',
    );
  }

  const discussKeys = config.DISCUSS_ENCRYPTION_KEYS;
  if (typeof discussKeys === 'string' && discussKeys.trim()) {
    const ring = parseDiscussEncryptionKeyRing(
      discussKeys,
      typeof config.DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION === 'string'
        ? config.DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION
        : undefined,
    );
    for (const secret of [accessSecret, refreshSecret]) {
      const secretBytes = Buffer.from(secret, 'utf8');
      if (
        secretBytes.length >= 32 &&
        [...ring.keys.values()].some(
          (key) => key.length === 32 && key.equals(secretBytes.subarray(0, 32)),
        )
      ) {
        throw new Error(
          'DISCUSS_ENCRYPTION_KEYS must be different from JWT secrets.',
        );
      }
    }
  } else if (config.NODE_ENV === 'production') {
    throw new Error('DISCUSS_ENCRYPTION_KEYS is required in production.');
  }

  if (config.NODE_ENV === 'production') {
    requiredString(config, 'FRONTEND_URL');
    requiredString(config, 'SMTP_HOST');
    requiredString(config, 'SMTP_USER');
    requiredString(config, 'SMTP_PASSWORD');
    requiredString(config, 'MAIL_FROM');
  }

  return config;
}

function requiredString(config: Record<string, unknown>, name: string) {
  const value = config[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${name} is required.`);
  }
  return value.trim();
}
