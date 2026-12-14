import assert from "node:assert/strict";
import {
  evaluateAdminUserDeleteGuard,
  classifyIdentityDeleteResult,
  buildUserDeletionWrites
} from "../api/_adminUserDeleteLogic.js";
import {
  generateInviteCode,
  validateCustomInviteCode,
  validateTeacherRegistrationPayload
} from "../api/_teacherInviteLogic.js";
import {
  TEACHER_REG_RATE_LIMIT,
  extractClientIp,
  hashClientIp,
  buildRateLimitDocId,
  evaluateRateLimitWindow,
  computeNextRateLimitRecord,
  createInMemoryRateLimitCache
} from "../api/_rateLimitLogic.js";

// =====================================================================
// Suite 1: Admin User Deletion Safety Guards
// =====================================================================
{
  const missingUid = evaluateAdminUserDeleteGuard({
    actorUid: "admin-1",
    targetUid: "   ",
    targetUserDoc: { exists: false, data: null },
    adminUserIds: ["admin-1"]
  });
  assert.equal(missingUid.ok, false);
  assert.equal(missingUid.status, 400);

  const selfDelete = evaluateAdminUserDeleteGuard({
    actorUid: "admin-1",
    targetUid: "admin-1",
    targetUserDoc: { exists: true, data: { roles: ["admin"] } },
    adminUserIds: ["admin-1", "admin-2"]
  });
  assert.equal(selfDelete.ok, false);
  assert.equal(selfDelete.status, 400);
  assert.equal(selfDelete.code, "CANNOT_DELETE_SELF");
  assert.equal(
    selfDelete.message,
    "Không thể tự xóa tài khoản Quản trị viên đang đăng nhập."
  );

  const lastAdmin = evaluateAdminUserDeleteGuard({
    actorUid: "admin-actor",
    targetUid: "admin-only",
    targetUserDoc: { exists: true, data: { roles: ["admin"] } },
    adminUserIds: ["admin-only"]
  });
  assert.equal(lastAdmin.ok, false);
  assert.equal(lastAdmin.status, 409);
  assert.equal(lastAdmin.code, "CANNOT_DELETE_LAST_ADMIN");

  const secondAdmin = evaluateAdminUserDeleteGuard({
    actorUid: "admin-1",
    targetUid: "admin-2",
    targetUserDoc: { exists: true, data: { roles: ["admin"] } },
    adminUserIds: ["admin-1", "admin-2"]
  });
  assert.equal(secondAdmin.ok, true);

  const regularUser = evaluateAdminUserDeleteGuard({
    actorUid: "admin-1",
    targetUid: "teacher-1",
    targetUserDoc: { exists: true, data: { roles: ["teacher"] } },
    adminUserIds: ["admin-1"]
  });
  assert.equal(regularUser.ok, true);
}

// =====================================================================
// Suite 2: Identity Toolkit Delete Idempotency
// =====================================================================
{
  const deletedOk = classifyIdentityDeleteResult({
    status: 200,
    body: { kind: "identitytoolkit#DeleteAccountResponse" }
  });
  assert.equal(deletedOk.ok, true);
  assert.equal(deletedOk.alreadyMissing, false);

  const notFound = classifyIdentityDeleteResult({
    status: 400,
    body: { error: { code: 400, message: "USER_NOT_FOUND" } }
  });
  assert.equal(notFound.ok, true);
  assert.equal(notFound.alreadyMissing, true);

  const upstreamErr = classifyIdentityDeleteResult({
    status: 500,
    body: { error: { code: 500, message: "INTERNAL_ERROR" } }
  });
  assert.equal(upstreamErr.ok, false);
  assert.equal(upstreamErr.status, 502);

  const permErr = classifyIdentityDeleteResult({
    status: 403,
    body: { error: { code: 403, message: "PERMISSION_DENIED" } }
  });
  assert.equal(permErr.ok, false);
  assert.equal(permErr.status, 502);
}

// =====================================================================
// Suite 3: Atomic Firestore User + Username Deletion Safety
// =====================================================================
{
  const fakeDocName = (projectId, path) => `projects/${projectId}/databases/(default)/documents/${path}`;

  // Matching username owner -> deletes both users/{uid} and usernames/{uname}
  const matched = buildUserDeletionWrites({
    projectId: "demo-proj",
    targetUid: "uid-123",
    targetUserDoc: { exists: true, data: { username: "GV_Toan01" } },
    usernameDoc: { exists: true, data: { uid: "uid-123", username: "GV_Toan01" } },
    docNameFn: fakeDocName
  });
  assert.equal(matched.writes.length, 2);
  assert.equal(
    matched.writes[0].delete,
    "projects/demo-proj/databases/(default)/documents/users/uid-123"
  );
  assert.equal(
    matched.writes[1].delete,
    "projects/demo-proj/databases/(default)/documents/usernames/gv_toan01"
  );
  assert.equal(matched.deletedUsername, "gv_toan01");

  // Mismatched username owner -> must NOT delete someone else's username mapping
  const mismatched = buildUserDeletionWrites({
    projectId: "demo-proj",
    targetUid: "uid-123",
    targetUserDoc: { exists: true, data: { username: "gv_toan01" } },
    usernameDoc: { exists: true, data: { uid: "uid-other-999", username: "gv_toan01" } },
    docNameFn: fakeDocName
  });
  assert.equal(mismatched.writes.length, 1);
  assert.equal(
    mismatched.writes[0].delete,
    "projects/demo-proj/databases/(default)/documents/users/uid-123"
  );
  assert.equal(mismatched.deletedUsername, null);

  // Missing username doc -> only deletes users/{uid}
  const missingUname = buildUserDeletionWrites({
    projectId: "demo-proj",
    targetUid: "uid-123",
    targetUserDoc: { exists: true, data: { username: "gv_toan01" } },
    usernameDoc: { exists: false, data: null },
    docNameFn: fakeDocName
  });
  assert.equal(missingUname.writes.length, 1);
  assert.equal(missingUname.deletedUsername, null);
}

// =====================================================================
// Suite 4: Stronger Invite Codes & Backwards Compatibility
// =====================================================================
{
  const generated = generateInviteCode("THPT Nguyễn Khánh Bình");
  assert.match(generated, /^GV-THPTNKB-[A-Z2-9]{6}$/);

  const tooShort = validateCustomInviteCode("AB12");
  assert.equal(tooShort.ok, false);

  const fiveChars = validateCustomInviteCode("AB123");
  assert.equal(fiveChars.ok, false);

  const sixChars = validateCustomInviteCode(" gv-2026 ");
  assert.equal(sixChars.ok, true);
  assert.equal(sixChars.code, "GV-2026");

  // Legacy 4-char invite codes remain accepted by registration payload validator
  const legacyPayload = validateTeacherRegistrationPayload({
    full_name: "Trần Văn Bình",
    subject: "Toán",
    username: "gvbinh01",
    email: "gvbinh01@school.edu.vn",
    password: "password123",
    invite_code: "GV26"
  });
  assert.equal(legacyPayload.ok, true);
  assert.equal(legacyPayload.data.invite_code, "GV26");
}

// =====================================================================
// Suite 5: 15-Minute Rate Limit Logic & IP Anonymization
// =====================================================================
{
  // IP extraction
  assert.equal(
    extractClientIp({ "x-real-ip": "203.0.113.10", "x-forwarded-for": "198.51.100.1, 10.0.0.1" }),
    "203.0.113.10"
  );
  assert.equal(
    extractClientIp({ "X-Forwarded-For": "198.51.100.5, 10.0.0.1" }),
    "198.51.100.5"
  );
  assert.equal(extractClientIp({}), "unknown");

  // Stable salted SHA-256 IP hash (never stores raw IP)
  const ip = "203.0.113.42";
  const hash1 = hashClientIp(ip, "webexam-prod");
  const hash2 = hashClientIp(ip, "webexam-prod");
  const hashOtherSalt = hashClientIp(ip, "other-project");
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hashOtherSalt);
  assert.equal(hash1.includes("203.0.113"), false);
  assert.match(hash1, /^[a-f0-9]{32}$/);
  assert.equal(buildRateLimitDocId("reg_teacher", hash1), `reg_teacher_${hash1}`);

  // Window evaluation
  const t0 = Date.parse("2026-12-14T10:00:00Z");
  const underLimit = evaluateRateLimitWindow(
    { window_start_ms: t0, total_count: 5, fail_count: 3 },
    t0 + 60_000,
    TEACHER_REG_RATE_LIMIT
  );
  assert.equal(underLimit.allowed, true);
  assert.equal(underLimit.retryAfterSeconds, 0);

  // Blocked by fail_count >= 6
  const failBlocked = evaluateRateLimitWindow(
    { window_start_ms: t0, total_count: 6, fail_count: 6 },
    t0 + 5 * 60_000,
    TEACHER_REG_RATE_LIMIT
  );
  assert.equal(failBlocked.allowed, false);
  assert.equal(failBlocked.reason, "FAIL_LIMIT");
  assert.equal(failBlocked.retryAfterSeconds, 10 * 60);

  // Blocked by total_count >= 12
  const totalBlocked = evaluateRateLimitWindow(
    { window_start_ms: t0, total_count: 12, fail_count: 0 },
    t0 + 14 * 60_000 + 30_000,
    TEACHER_REG_RATE_LIMIT
  );
  assert.equal(totalBlocked.allowed, false);
  assert.equal(totalBlocked.reason, "TOTAL_LIMIT");
  assert.equal(totalBlocked.retryAfterSeconds, 30);

  // Auto-unlock after 15 minutes
  const unlocked = evaluateRateLimitWindow(
    { window_start_ms: t0, total_count: 12, fail_count: 6 },
    t0 + 15 * 60_000,
    TEACHER_REG_RATE_LIMIT
  );
  assert.equal(unlocked.allowed, true);
  assert.equal(unlocked.totalCount, 0);
  assert.equal(unlocked.failCount, 0);

  // State transitions: invite_failure, other_attempt, success
  const afterFail = computeNextRateLimitRecord(null, {
    outcome: "invite_failure",
    nowMs: t0,
    config: TEACHER_REG_RATE_LIMIT
  });
  assert.equal(afterFail.total_count, 1);
  assert.equal(afterFail.fail_count, 1);
  assert.equal(afterFail.window_start_ms, t0);

  const afterOther = computeNextRateLimitRecord(afterFail, {
    outcome: "other_attempt",
    nowMs: t0 + 10_000,
    config: TEACHER_REG_RATE_LIMIT
  });
  assert.equal(afterOther.total_count, 2);
  assert.equal(afterOther.fail_count, 1);

  const afterSuccess = computeNextRateLimitRecord(afterOther, {
    outcome: "success",
    nowMs: t0 + 20_000,
    config: TEACHER_REG_RATE_LIMIT
  });
  assert.equal(afterSuccess.total_count, 3);
  assert.equal(afterSuccess.fail_count, 0);

  // In-memory short-TTL cache
  const cache = createInMemoryRateLimitCache({ ttlMs: 5000, maxEntries: 2 });
  cache.set("k1", { window_start_ms: t0, total_count: 12, fail_count: 6 }, t0);
  assert.deepEqual(cache.get("k1", t0 + 4999), {
    window_start_ms: t0,
    total_count: 12,
    fail_count: 6
  });
  assert.equal(cache.get("k1", t0 + 5001), null);
}

console.log("adminUsersAndRateLimit.test.mjs: 5 test suites passed.");
