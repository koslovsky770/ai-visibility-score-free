import { Redis } from "@upstash/redis";
import type { FreeAnalysisReport } from "./types";

// Usage limits for the free check (all windows 48h unless noted):
// - per email: 3 checks (e.g. site, re-check after fixes, one more site)
// - per domain: 2 checks (before and after fixing)
// - per IP: 4 checks
// - global: 100 checks per 24h, a cost ceiling for the whole free tool
// A result is cached for only 10 minutes (stops double-click duplicates);
// every later check is a fresh scan, so a re-check after fixes shows the
// real new score.
const EMAIL_LIMIT = 3;
const EMAIL_WINDOW_SECONDS = 48 * 60 * 60;
const DOMAIN_LIMIT = 2;
const DOMAIN_WINDOW_SECONDS = 48 * 60 * 60;
const IP_LIMIT = 4;
const IP_WINDOW_SECONDS = 48 * 60 * 60;
const GLOBAL_LIMIT = 100;
const GLOBAL_WINDOW_SECONDS = 24 * 60 * 60;
const CACHE_TTL_SECONDS = 10 * 60;

export interface QuotaResult {
  allowed: boolean;
  message?: string;
}

let redisClient: Redis | null | undefined;

/**
 * Rate limiting and result caching both need state shared across Vercel's
 * isolated function instances — in-memory storage would not work. All of
 * this is a no-op (requests always allowed, cache always misses) until Redis
 * is configured (connect "Upstash for Redis" from the Vercel project's
 * Storage tab). This keeps local dev and any deploy without Redis working,
 * just unprotected.
 *
 * Vercel's Marketplace integration for Upstash injects KV_REST_API_URL /
 * KV_REST_API_TOKEN (its own "KV" naming), not the UPSTASH_REDIS_REST_* names
 * from Upstash's own docs — support both so either connection method works.
 */
function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    console.warn("Redis env vars not set — rate limiting and result caching are disabled.");
    redisClient = null;
    return null;
  }
  // retry: no automatic retries - a dead/unreachable database must fail in
  // milliseconds, not burn ~4s per call (that added ~20s per check and pushed
  // requests past the 60s function limit).
  redisClient = new Redis({ url, token, retry: { retries: 0 } });
  return redisClient;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function extractDomain(url: string): string {
  try {
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(normalized).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

// After a failed Redis call, skip Redis entirely for a short while so a
// broken database costs the user nothing instead of a delay on every step.
let redisDownUntil = 0;
const REDIS_TIMEOUT_MS = 1500;

function redisAvailable(): boolean {
  return Date.now() >= redisDownUntil;
}

function markRedisDown(): void {
  redisDownUntil = Date.now() + 60_000;
}

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("Redis timeout")), REDIS_TIMEOUT_MS)),
  ]);
}

async function slidingWindowCheck(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const client = getRedis();
  if (!client || !redisAvailable()) return true;

  // Fail open: a Redis outage must never take the whole app down.
  try {
    const now = Date.now();
    const windowStart = now - windowSeconds * 1000;
    await withTimeout(client.zremrangebyscore(key, 0, windowStart));
    const count = await withTimeout(client.zcard(key));
    if (count >= limit) return false;

    await withTimeout(client.zadd(key, { score: now, member: `${now}-${Math.random().toString(36).slice(2)}` }));
    await withTimeout(client.expire(key, windowSeconds));
    return true;
  } catch (err) {
    markRedisDown();
    console.error("Redis quota check failed — allowing request", err);
    return true;
  }
}

export async function checkEmailQuota(email: string): Promise<QuotaResult> {
  const allowed = await slidingWindowCheck(`quota:email:${normalizeEmail(email)}`, EMAIL_LIMIT, EMAIL_WINDOW_SECONDS);
  return allowed
    ? { allowed }
    : { allowed, message: `כתובת האימייל הזו כבר ניצלה את ${EMAIL_LIMIT} הבדיקות החינמיות ב-48 השעות האחרונות.` };
}

export async function checkDomainQuota(url: string): Promise<QuotaResult> {
  const domain = extractDomain(url);
  const allowed = await slidingWindowCheck(`quota:domain:${domain}`, DOMAIN_LIMIT, DOMAIN_WINDOW_SECONDS);
  return allowed
    ? { allowed }
    : { allowed, message: `האתר ${domain} כבר נבדק ${DOMAIN_LIMIT} פעמים ב-48 השעות האחרונות במסגרת הבדיקה החינמית (בדיקה לפני התיקונים ובדיקה אחריהם).` };
}

export async function checkGlobalQuota(): Promise<QuotaResult> {
  const allowed = await slidingWindowCheck("quota:global", GLOBAL_LIMIT, GLOBAL_WINDOW_SECONDS);
  return allowed ? { allowed } : { allowed, message: "הבדיקה החינמית עמוסה כרגע. נסו שוב מחר." };
}

export async function checkIpQuota(ip: string): Promise<QuotaResult> {
  const allowed = await slidingWindowCheck(`quota:ip:${ip}`, IP_LIMIT, IP_WINDOW_SECONDS);
  return allowed ? { allowed } : { allowed, message: "בוצעו יותר מדי בדיקות מהרשת שלך. נסו שוב בעוד יומיים." };
}

// "v2" bumps the key namespace so stale entries written under the old 48h
// TTL (before it was temporarily shortened for testing) are orphaned
// instead of still being served — changing CACHE_TTL_SECONDS only affects
// new writes, not ones already sitting in Redis with the old expiry.
function cacheKey(url: string): string {
  return `cache:report:v4:${extractDomain(url)}`;
}

export async function getCachedReport(url: string): Promise<FreeAnalysisReport | null> {
  const client = getRedis();
  if (!client || !redisAvailable()) return null;
  try {
    return await withTimeout(client.get<FreeAnalysisReport>(cacheKey(url)));
  } catch (err) {
    markRedisDown();
    console.error("Failed to read cached report", err);
    return null;
  }
}

export async function setCachedReport(url: string, report: FreeAnalysisReport): Promise<void> {
  const client = getRedis();
  if (!client || !redisAvailable()) return;
  try {
    await withTimeout(client.set(cacheKey(url), report, { ex: CACHE_TTL_SECONDS }));
  } catch (err) {
    markRedisDown();
    console.error("Failed to write cached report", err);
  }
}
