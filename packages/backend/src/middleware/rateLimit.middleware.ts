import rateLimit from 'express-rate-limit';
import type { Request } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  message: string;
  keyByUser?: boolean;
}

/**
 * Creates a standardized Express rate limiter with RFC RateLimit-* headers.
 * When keyByUser is true (default for authenticated routes), limits are tracked
 * per authenticated userId so officers behind a shared corporate NAT do not
 * throttle one another.
 */
export function createRateLimiter({
  windowMs,
  max,
  message,
  keyByUser = true,
}: RateLimiterOptions) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'TooManyRequests', message },
    ...(keyByUser
      ? {
          keyGenerator: (req: Request) =>
            req.user?.userId ? `user:${req.user.userId}` : req.ip ?? 'unknown',
        }
      : {}),
  });
}

// 15 login attempts per 15 minutes per IP
export const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 15),
  message: 'Too many login attempts. Please try again later.',
  keyByUser: false,
});

// 20 AI/analysis/report operations per 15 minutes per user
export const aiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AI_RATE_LIMIT_MAX ?? 20),
  message: 'Too many AI analysis requests. Please wait a few minutes and try again.',
  keyByUser: true,
});

// 15 PDF/DOCX export or file-extraction operations per 15 minutes per user
export const exportLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.EXPORT_RATE_LIMIT_MAX ?? 15),
  message: 'Too many document export requests. Please wait a few minutes and try again.',
  keyByUser: true,
});
