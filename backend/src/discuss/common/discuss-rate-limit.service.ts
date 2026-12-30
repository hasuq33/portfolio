import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type Bucket = { timestamps: number[]; windowMs: number; limit: number };

@Injectable()
export class DiscussRateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly config: ConfigService) {}

  consume(userId: string, action: 'message' | 'conversation' | 'typing') {
    const limits = {
      message: {
        limit: this.positiveInt('DISCUSS_RATE_LIMIT_MESSAGES_PER_MINUTE', 60),
        windowMs: 60_000,
      },
      conversation: {
        limit: this.positiveInt(
          'DISCUSS_RATE_LIMIT_CONVERSATIONS_PER_HOUR',
          20,
        ),
        windowMs: 3_600_000,
      },
      typing: {
        limit: this.positiveInt('DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS', 20),
        windowMs: 10_000,
      },
    }[action];
    const key = `${action}:${userId}`;
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [], ...limits };
      this.buckets.set(key, bucket);
    }
    bucket.timestamps = bucket.timestamps.filter(
      (timestamp) => now - timestamp < bucket.windowMs,
    );
    if (bucket.timestamps.length >= bucket.limit) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message:
            'You are sending requests too quickly. Please try again shortly.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    bucket.timestamps.push(now);

    if (this.buckets.size > 10_000) {
      for (const [bucketKey, entry] of this.buckets) {
        if (
          !entry.timestamps.some(
            (timestamp) => now - timestamp < entry.windowMs,
          )
        ) {
          this.buckets.delete(bucketKey);
        }
      }
    }
  }

  private positiveInt(name: string, fallback: number) {
    const value = Number(this.config.get<string>(name) ?? fallback);
    return Number.isInteger(value) && value > 0 ? value : fallback;
  }
}

export function assertSocketPayloadObject(
  value: unknown,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Invalid socket payload.');
  }
}
