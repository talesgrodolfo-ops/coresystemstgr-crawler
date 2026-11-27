import type { Store } from './store-interface.js'

export type RateLimitResult = {
  allowed: boolean
  remaining: number
  limit: number
  resetAt: string
  reason?: string
}

export async function consumeRateLimit(
  store: Store,
  bucket: string,
  limit: number,
  windowMs = 60 * 60 * 1000
): Promise<RateLimitResult> {
  const now = Date.now()
  const resetAt = new Date(now + windowMs).toISOString()
  const count = await store.countRateLimitEvents(bucket, windowMs)

  if (count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      limit,
      resetAt,
      reason: `Limite de ${limit} requisições/hora atingido para ${bucket}`,
    }
  }

  await store.addRateLimitEvent(bucket)
  return {
    allowed: true,
    remaining: Math.max(0, limit - count - 1),
    limit,
    resetAt,
  }
}

export async function peekRateLimit(
  store: Store,
  bucket: string,
  limit: number,
  windowMs = 60 * 60 * 1000
): Promise<RateLimitResult> {
  const count = await store.countRateLimitEvents(bucket, windowMs)
  const resetAt = new Date(Date.now() + windowMs).toISOString()
  return {
    allowed: count < limit,
    remaining: Math.max(0, limit - count),
    limit,
    resetAt,
    reason: count >= limit ? `Limite de ${limit} requisições/hora atingido` : undefined,
  }
}
