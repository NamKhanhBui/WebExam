import crypto from "node:crypto";

export const TEACHER_REG_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  maxTotal: 12,
  maxFailures: 6,
  memCacheTtlMs: 5000
};

export const EXAM_PIN_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  maxTotal: 20,
  maxFailures: 8,
  memCacheTtlMs: 5000
};

export const AI_PARSER_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  maxTotal: 30,
  maxFailures: 30,
  memCacheTtlMs: 5000
};

export function extractClientIp(headers = {}) {
  const normalized = {};
  if (headers && typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      normalized[String(k).toLowerCase()] = v;
    }
  }

  const realIp = normalized["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim().slice(0, 100);
  }

  const forwarded = normalized["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    const first = forwarded
      .split(",")
      .map((s) => s.trim())
      .find(Boolean);
    if (first) return first.slice(0, 100);
  }

  return "unknown";
}

export function hashClientIp(ip, salt = "") {
  return crypto
    .createHash("sha256")
    .update(`${String(salt || "")}:${String(ip || "unknown")}`)
    .digest("hex")
    .slice(0, 32);
}

export function buildRateLimitDocId(scope, ipHash) {
  const cleanScope = String(scope || "rl").replace(/[^a-zA-Z0-9_-]/g, "");
  return `${cleanScope}_${String(ipHash || "")}`;
}

export function hashScopedKey(scope, salt = "", parts = []) {
  const cleanScope = String(scope || "rl").replace(/[^a-zA-Z0-9_-]/g, "");
  const payload = [String(salt || ""), ...(Array.isArray(parts) ? parts : [parts]).map((p) => String(p ?? ""))].join(":");
  const digest = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 32);
  return `${cleanScope}_${digest}`;
}

export function evaluateRateLimitWindow(
  record,
  nowMs = Date.now(),
  config = TEACHER_REG_RATE_LIMIT
) {
  const windowMs = Number(config?.windowMs || TEACHER_REG_RATE_LIMIT.windowMs);
  const maxTotal = Number(config?.maxTotal || TEACHER_REG_RATE_LIMIT.maxTotal);
  const maxFailures = Number(config?.maxFailures || TEACHER_REG_RATE_LIMIT.maxFailures);

  const windowStartMs = Number(record?.window_start_ms || 0);
  const isActive =
    Boolean(record) &&
    Number.isFinite(windowStartMs) &&
    windowStartMs > 0 &&
    nowMs - windowStartMs < windowMs;

  if (!isActive) {
    return {
      allowed: true,
      blocked: false,
      reason: null,
      retryAfterSeconds: 0,
      windowStartMs: nowMs,
      totalCount: 0,
      failCount: 0,
      expired: true
    };
  }

  const totalCount = Math.max(0, Number(record.total_count || 0));
  const failCount = Math.max(0, Number(record.fail_count || 0));
  const blockedByFail = failCount >= maxFailures;
  const blockedByTotal = totalCount >= maxTotal;
  const blocked = blockedByFail || blockedByTotal;
  const remainingMs = Math.max(0, windowStartMs + windowMs - nowMs);
  const retryAfterSeconds = blocked ? Math.max(1, Math.ceil(remainingMs / 1000)) : 0;

  return {
    allowed: !blocked,
    blocked,
    reason: blockedByFail ? "FAIL_LIMIT" : blockedByTotal ? "TOTAL_LIMIT" : null,
    retryAfterSeconds,
    windowStartMs,
    totalCount,
    failCount,
    expired: false
  };
}

/**
 * Computes the next rate limit record after handling a request.
 * - `invite_failure`: increments both `total_count` and `fail_count`
 * - `other_attempt`: increments `total_count` only
 * - `success`: increments `total_count` and resets `fail_count` to 0
 */
export function computeNextRateLimitRecord(
  currentRecord,
  { outcome = "other_attempt", nowMs = Date.now(), config = TEACHER_REG_RATE_LIMIT } = {}
) {
  const state = evaluateRateLimitWindow(currentRecord, nowMs, config);
  const baseTotal = state.expired ? 0 : state.totalCount;
  const baseFail = state.expired ? 0 : state.failCount;
  const windowStartMs = state.expired ? nowMs : state.windowStartMs;

  const nextTotal = baseTotal + 1;
  let nextFail = baseFail;
  if (outcome === "invite_failure") {
    nextFail = baseFail + 1;
  } else if (outcome === "success") {
    nextFail = 0;
  }

  return {
    window_start_ms: windowStartMs,
    total_count: nextTotal,
    fail_count: nextFail,
    updated_at: new Date(nowMs).toISOString()
  };
}

export function createInMemoryRateLimitCache({ ttlMs = 5000, maxEntries = 500 } = {}) {
  const store = new Map();

  return {
    get(key, nowMs = Date.now()) {
      const entry = store.get(key);
      if (!entry) return null;
      if (nowMs - entry.cachedAt > ttlMs) {
        store.delete(key);
        return null;
      }
      return entry.record;
    },
    set(key, record, nowMs = Date.now()) {
      if (!store.has(key) && store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, { record, cachedAt: nowMs });
    },
    clear() {
      store.clear();
    }
  };
}
