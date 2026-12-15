import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import prisma from '../config/database';

interface WindowCounter {
  count: number;
  resetAt: number;
}

const ipWindowStore = new Map<string, WindowCounter>();
const accountFailureStore = new Map<string, WindowCounter>();
const lockedAccounts = new Map<string, { lockedAt: number; unlockAt: number; reason: string; attempts: number }>();

const LOGIN_IP_MAX = 20;
const LOGIN_IP_WINDOW_MS = 15 * 60 * 1000; // 15 menit
const LOGIN_ACCOUNT_MAX_FAILURES = 5;
const LOGIN_ACCOUNT_WINDOW_MS = 15 * 60 * 1000; // 15 menit
const LOGIN_ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000; // 15 menit TTL lockout

const SIGNUP_IP_MAX = 3;
const SIGNUP_IP_WINDOW_MS = 60 * 60 * 1000; // 1 jam
const SIGNUP_EMAIL_MAX = 3;
const SIGNUP_EMAIL_WINDOW_MS = 60 * 60 * 1000; // 1 jam

const SENSITIVE_IP_MAX = 15;
const SENSITIVE_IP_WINDOW_MS = 15 * 60 * 1000; // 15 menit
const SENSITIVE_IDENTIFIER_MAX = 5;
const SENSITIVE_IDENTIFIER_WINDOW_MS = 15 * 60 * 1000; // 15 menit

const MFA_VERIFY_MAX_FAILURES = 5;
const MFA_VERIFY_WINDOW_MS = 10 * 60 * 1000; // 10 menit
const mfaFailureStore = new Map<string, WindowCounter>();

const MAX_STORE_ENTRIES = 10_000;

function pruneExpired(store: Map<string, WindowCounter>, now = Date.now()) {
  if (store.size < 200) return;
  for (const [key, entry] of store.entries()) {
    if (entry.resetAt <= now) store.delete(key);
  }
  if (store.size >= MAX_STORE_ENTRIES) {
    const excess = store.size - MAX_STORE_ENTRIES + 1;
    let removed = 0;
    for (const key of store.keys()) {
      store.delete(key);
      if (++removed >= excess) break;
    }
  }
}

function pruneExpiredLocks(now = Date.now()) {
  if (lockedAccounts.size < 200) return;
  for (const [key, entry] of lockedAccounts.entries()) {
    if (entry.unlockAt <= now) lockedAccounts.delete(key);
  }
  if (lockedAccounts.size >= MAX_STORE_ENTRIES) {
    const excess = lockedAccounts.size - MAX_STORE_ENTRIES + 1;
    let removed = 0;
    for (const key of lockedAccounts.keys()) {
      lockedAccounts.delete(key);
      if (++removed >= excess) break;
    }
  }
}

// Periodic background cleanup (single-instance memory hygiene)
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  pruneExpired(ipWindowStore, now);
  pruneExpired(accountFailureStore, now);
  pruneExpired(mfaFailureStore, now);
  pruneExpiredLocks(now);
}, 5 * 60 * 1000);
cleanupTimer.unref();

function normalizeIdentifier(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function hashIdentifier(identifier: string): string {
  return crypto.createHash('sha256').update(identifier).digest('hex').slice(0, 16);
}

function clientIp(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
}

async function logAuthSecurityEvent(action: string, req: Request, identifierHash?: string, detail?: string) {
  try {
    await (prisma as any).core_audit_event?.create?.({
      data: {
        id: crypto.randomUUID(),
        event_type: action,
        entity_name: 'AUTH_SECURITY',
        entity_id: identifierHash || clientIp(req),
        before_data: {},
        after_data: {
          detail: detail ?? null,
          identifier_hash: identifierHash ?? null,
          ip_address: clientIp(req),
          user_agent: String(req.headers['user-agent'] || '').slice(0, 255),
        },
        occurred_at: new Date(),
      },
    });
  } catch {
    // Non-blocking best-effort audit log
  }
}

function incrementWindow(store: Map<string, WindowCounter>, key: string, windowMs: number): WindowCounter {
  const now = Date.now();
  pruneExpired(store, now);
  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    const next = { count: 1, resetAt: now + windowMs };
    store.set(key, next);
    return next;
  }
  existing.count += 1;
  return existing;
}

export function isAccountLocked(identifier: string): boolean {
  const id = normalizeIdentifier(identifier);
  if (!id) return false;
  const entry = lockedAccounts.get(id);
  if (!entry) return false;
  if (Date.now() >= entry.unlockAt) {
    lockedAccounts.delete(id);
    return false;
  }
  return true;
}

export function getAccountLockRemainingSeconds(identifier: string): number {
  const id = normalizeIdentifier(identifier);
  if (!id) return 0;
  const entry = lockedAccounts.get(id);
  if (!entry) return 0;
  const remaining = Math.ceil((entry.unlockAt - Date.now()) / 1000);
  if (remaining <= 0) {
    lockedAccounts.delete(id);
    return 0;
  }
  return remaining;
}

export function unlockAuthAccount(identifier: string): boolean {
  const id = normalizeIdentifier(identifier);
  if (!id) return false;
  const existed = lockedAccounts.delete(id);
  for (const key of accountFailureStore.keys()) {
    if (key.endsWith(`:${id}`)) accountFailureStore.delete(key);
  }
  return existed;
}

export function recordAuthFailure(ip: string, identifier: string): { locked: boolean; attempts: number } {
  const id = normalizeIdentifier(identifier);
  if (!id) return { locked: false, attempts: 0 };
  const compositeKey = `${ip}:${id}`;
  const entry = incrementWindow(accountFailureStore, compositeKey, LOGIN_ACCOUNT_WINDOW_MS);
  if (entry.count >= LOGIN_ACCOUNT_MAX_FAILURES) {
    const now = Date.now();
    pruneExpiredLocks(now);
    lockedAccounts.set(id, {
      lockedAt: now,
      unlockAt: now + LOGIN_ACCOUNT_LOCKOUT_MS,
      reason: 'Terlalu banyak percobaan login gagal',
      attempts: entry.count,
    });
    return { locked: true, attempts: entry.count };
  }
  return { locked: false, attempts: entry.count };
}

export function recordAuthSuccess(ip: string, identifier: string): void {
  const id = normalizeIdentifier(identifier);
  if (!id) return;
  accountFailureStore.delete(`${ip}:${id}`);
}

export function loginRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = clientIp(req);
  const identifier = normalizeIdentifier(req.body?.email || req.body?.username);

  if (identifier && isAccountLocked(identifier)) {
    const retryAfter = Math.max(1, getAccountLockRemainingSeconds(identifier));
    res.setHeader('Retry-After', String(retryAfter));
    void logAuthSecurityEvent('AUTH_ACCOUNT_LOCKED', req, hashIdentifier(identifier), 'Locked account login attempt');
    res.status(423).json({
      success: false,
      error_code: 'ACCOUNT_LOCKED',
      message:
        `Akun dikunci sementara karena terlalu banyak percobaan login gagal (maksimal 5 kali). Coba lagi dalam ${Math.ceil(retryAfter / 60)} menit atau hubungi Administrator TI.`,
    });
    return;
  }

  const ipCounter = incrementWindow(ipWindowStore, `login:ip:${ip}`, LOGIN_IP_WINDOW_MS);
  if (ipCounter.count > LOGIN_IP_MAX) {
    const retryAfter = Math.max(1, Math.ceil((ipCounter.resetAt - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    void logAuthSecurityEvent('AUTH_RATE_LIMITED', req, identifier ? hashIdentifier(identifier) : undefined, 'IP login flood');
    res.status(429).json({
      success: false,
      error_code: 'RATE_LIMITED',
      message: `Terlalu banyak percobaan login dari jaringan Anda. Coba lagi dalam ${retryAfter} detik.`,
    });
    return;
  }

  next();
}

export function signupRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = clientIp(req);
  const identifier = normalizeIdentifier(req.body?.email || req.body?.username);
  const ipCounter = incrementWindow(ipWindowStore, `signup:ip:${ip}`, SIGNUP_IP_WINDOW_MS);
  if (ipCounter.count > SIGNUP_IP_MAX) {
    const retryAfter = Math.max(1, Math.ceil((ipCounter.resetAt - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    void logAuthSecurityEvent('AUTH_SIGNUP_RATE_LIMITED', req, identifier ? hashIdentifier(identifier) : undefined, 'Signup IP rate limit exceeded');
    res.status(429).json({
      success: false,
      error_code: 'RATE_LIMITED',
      message: 'Terlalu banyak permintaan pendaftaran atau undangan dari jaringan Anda. Silakan coba lagi nanti.',
    });
    return;
  }

  if (identifier) {
    const emailHash = hashIdentifier(identifier);
    const emailCounter = incrementWindow(ipWindowStore, `signup:email:${emailHash}`, SIGNUP_EMAIL_WINDOW_MS);
    if (emailCounter.count > SIGNUP_EMAIL_MAX) {
      const retryAfter = Math.max(1, Math.ceil((emailCounter.resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      void logAuthSecurityEvent('AUTH_SIGNUP_RATE_LIMITED', req, emailHash, 'Signup email rate limit exceeded');
      res.status(429).json({
        success: false,
        error_code: 'RATE_LIMITED',
        message: `Terlalu banyak permintaan untuk email tersebut. Coba lagi dalam ${retryAfter} detik.`,
      });
      return;
    }
  }
  next();
}

export function sensitiveAuthRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = clientIp(req);
  const identifier = normalizeIdentifier(req.body?.email || req.body?.username || (req.user as any)?.email);
  const idHash = identifier ? hashIdentifier(identifier) : undefined;

  const ipCounter = incrementWindow(ipWindowStore, `sensitive:ip:${ip}`, SENSITIVE_IP_WINDOW_MS);
  if (ipCounter.count > SENSITIVE_IP_MAX) {
    const retryAfter = Math.max(1, Math.ceil((ipCounter.resetAt - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    void logAuthSecurityEvent('AUTH_SENSITIVE_RATE_LIMITED', req, idHash, 'Sensitive auth IP rate limit exceeded');
    res.status(429).json({
      success: false,
      error_code: 'RATE_LIMITED',
      message: `Terlalu banyak permintaan verifikasi atau keamanan dari jaringan Anda. Coba lagi dalam ${retryAfter} detik.`,
    });
    return;
  }

  if (idHash) {
    const emailCounter = incrementWindow(ipWindowStore, `sensitive:email:${idHash}`, SENSITIVE_IDENTIFIER_WINDOW_MS);
    if (emailCounter.count > SENSITIVE_IDENTIFIER_MAX) {
      const retryAfter = Math.max(1, Math.ceil((emailCounter.resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      void logAuthSecurityEvent('AUTH_SENSITIVE_RATE_LIMITED', req, idHash, 'Sensitive auth email rate limit exceeded');
      res.status(429).json({
        success: false,
        error_code: 'RATE_LIMITED',
        message: `Terlalu banyak permintaan keamanan untuk akun ini. Coba lagi dalam ${retryAfter} detik.`,
      });
      return;
    }
  }
  next();
}

export function checkMfaVerifyRateLimit(challengeKey: string): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const existing = mfaFailureStore.get(challengeKey);
  if (existing && existing.resetAt > now && existing.count >= MFA_VERIFY_MAX_FAILURES) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

export function recordMfaFailure(challengeKey: string): number {
  return incrementWindow(mfaFailureStore, challengeKey, MFA_VERIFY_WINDOW_MS).count;
}

export function clearMfaFailures(challengeKey: string): void {
  mfaFailureStore.delete(challengeKey);
}

export function clearAllAuthRateLimitsForTests(): void {
  ipWindowStore.clear();
  accountFailureStore.clear();
  lockedAccounts.clear();
  mfaFailureStore.clear();
}
