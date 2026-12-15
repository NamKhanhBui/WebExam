import crypto from "node:crypto";
import {
  ApiAuthError,
  hasServiceAccount,
  getAdminAccessToken,
  verifyAuthUser,
  firestoreGetDoc,
  firestoreListCollection,
  firestoreCommitWrites,
  firestoreQueryByField,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import {
  mergeQuestionsWithAnswerKeys,
  gradeQuestionsGdpt2018Server,
  applyViolationDisqualification,
  validateExamSessionAccess,
  redactReviewIfLocked,
  normalizeClassCode,
  normalizeTargetClasses,
  parseIsoTimestampMs,
  VALID_SHOW_ANSWERS_MODES
} from "./_examLogic.js";
import { getPrimaryRole, canUserManageSubject } from "./_bulkAndScoreboardLogic.js";
import {
  EXAM_PIN_RATE_LIMIT,
  hashScopedKey,
  evaluateRateLimitWindow,
  computeNextRateLimitRecord,
  createInMemoryRateLimitCache
} from "./_rateLimitLogic.js";

const examPinRateLimitCache = createInMemoryRateLimitCache({
  ttlMs: EXAM_PIN_RATE_LIMIT.memCacheTtlMs,
  maxEntries: 500
});

async function checkExamPinRateLimit(projectId, adminToken, docId, nowMs) {
  const cachedRecord = examPinRateLimitCache.get(docId, nowMs);
  if (cachedRecord) {
    const cachedEval = evaluateRateLimitWindow(cachedRecord, nowMs, EXAM_PIN_RATE_LIMIT);
    if (!cachedEval.allowed) {
      return { evalResult: cachedEval, record: cachedRecord };
    }
  }
  try {
    const snap = await firestoreGetDoc(projectId, `rate_limits/${docId}`, adminToken);
    const record = snap.exists ? snap.data : null;
    examPinRateLimitCache.set(docId, record, nowMs);
    return {
      evalResult: evaluateRateLimitWindow(record, nowMs, EXAM_PIN_RATE_LIMIT),
      record
    };
  } catch (err) {
    console.error("[submit-exam] pin rate-limit read failed:", err?.message || err);
    return {
      evalResult: evaluateRateLimitWindow(cachedRecord, nowMs, EXAM_PIN_RATE_LIMIT),
      record: cachedRecord
    };
  }
}

async function persistExamPinRateLimit(projectId, adminToken, docId, currentRecord, outcome, nowMs) {
  const nextRecord = computeNextRateLimitRecord(currentRecord, {
    outcome,
    nowMs,
    config: EXAM_PIN_RATE_LIMIT
  });
  examPinRateLimitCache.set(docId, nextRecord, nowMs);
  try {
    await firestoreCommitWrites(
      projectId,
      [
        {
          update: {
            name: firestoreDocName(projectId, `rate_limits/${docId}`),
            fields: toFirestoreFields(nextRecord)
          }
        }
      ],
      adminToken
    );
  } catch (err) {
    console.error("[submit-exam] pin rate-limit write failed:", err?.message || err);
  }
}

// ===============================================================
// Module-level Exam & Answer-Key Cache (60s TTL, max 50 exams)
// ===============================================================
const EXAM_CACHE_TTL_MS = 60_000;
const EXAM_CACHE_MAX_SIZE = 50;
const EXAM_CACHE = new Map();

function pruneExamCache(nowMs = Date.now()) {
  for (const [key, entry] of EXAM_CACHE.entries()) {
    if (!entry || entry.expiresAt <= nowMs) {
      EXAM_CACHE.delete(key);
    }
  }
  while (EXAM_CACHE.size > EXAM_CACHE_MAX_SIZE) {
    const oldestKey = EXAM_CACHE.keys().next().value;
    if (oldestKey === undefined) break;
    EXAM_CACHE.delete(oldestKey);
  }
}

async function loadExamBundleCached(
  projectId,
  examId,
  adminToken,
  { needQuestions = true, bypassCache = false } = {}
) {
  const nowMs = Date.now();
  pruneExamCache(nowMs);

  const cacheKey = `${projectId}:${examId}`;
  const cached = !bypassCache ? EXAM_CACHE.get(cacheKey) : null;

  if (cached && cached.expiresAt > nowMs) {
    if (!needQuestions || cached.mergedQuestions !== null) {
      // Touch for LRU ordering
      EXAM_CACHE.delete(cacheKey);
      EXAM_CACHE.set(cacheKey, cached);
      return cached;
    }
  }

  // Need to fetch from Firestore (either cache miss, bypass, or needQuestions upgrade)
  const fetchExamMeta = !cached || cached.expiresAt <= nowMs || bypassCache;
  let examData = fetchExamMeta ? null : cached.examData;
  let sessionSecret = fetchExamMeta ? null : cached.sessionSecret;
  let mergedQuestions = fetchExamMeta ? null : cached.mergedQuestions;

  const promises = [];
  if (fetchExamMeta) {
    promises.push(
      firestoreGetDoc(projectId, `exams/${examId}`, adminToken).then((d) => ({ kind: "exam", d })),
      firestoreGetDoc(projectId, `exams/${examId}/session_secret/config`, adminToken)
        .then((d) => ({ kind: "secret", d }))
        .catch(() => ({ kind: "secret", d: { exists: false, data: null } }))
    );
  }
  if (needQuestions && mergedQuestions === null) {
    promises.push(
      firestoreListCollection(projectId, `exams/${examId}/questions`, adminToken).then((docs) => ({
        kind: "questions",
        docs
      })),
      firestoreListCollection(projectId, `exams/${examId}/answer_keys`, adminToken).then((docs) => ({
        kind: "keys",
        docs
      }))
    );
  }

  const results = await Promise.all(promises);
  let questionDocs = null;
  let answerKeyDocs = null;

  for (const r of results) {
    if (r.kind === "exam") {
      if (!r.d.exists || !r.d.data) return null;
      examData = r.d.data;
    } else if (r.kind === "secret") {
      sessionSecret = r.d.exists ? r.d.data : null;
    } else if (r.kind === "questions") {
      questionDocs = r.docs;
    } else if (r.kind === "keys") {
      answerKeyDocs = r.docs;
    }
  }

  if (!examData) return null;

  if (needQuestions && mergedQuestions === null) {
    const publicQuestions = (questionDocs || [])
      .map((d) => ({ id: d.id, ...d.data }))
      .sort((a, b) => (Number(a.order_index) || 0) - (Number(b.order_index) || 0));

    const answerKeysById = {};
    for (const kDoc of answerKeyDocs || []) {
      answerKeysById[kDoc.id] = kDoc.data;
    }
    mergedQuestions = mergeQuestionsWithAnswerKeys(publicQuestions, answerKeysById);
  }

  const entry = {
    examData,
    sessionSecret,
    mergedQuestions,
    expiresAt: nowMs + EXAM_CACHE_TTL_MS
  };
  EXAM_CACHE.set(cacheKey, entry);
  pruneExamCache(nowMs);
  return entry;
}

function sanitizeViolations(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100);
}

function isTeacherOrAdminUser(authUser) {
  const roles = Array.isArray(authUser?.roles) ? authUser.roles : [];
  return roles.some((r) => r === "teacher" || r === "admin");
}

async function handleGetSubmissionReview(req, res, submissionId) {
  if (!submissionId || submissionId.length > 128 || submissionId.includes("/")) {
    return res.status(400).json({ error: "Mã bài làm không hợp lệ." });
  }

  const authUser = await verifyAuthUser(req);
  if (!hasServiceAccount()) {
    return res.status(503).json({
      code: "SERVER_GRADING_NOT_CONFIGURED",
      error: "Hệ thống chấm bài phía máy chủ chưa được kích hoạt. Liên hệ Quản trị viên để bật tính năng này."
    });
  }

  const adminToken = await getAdminAccessToken();
  const projectId = authUser.projectId;
  const subDoc = await firestoreGetDoc(projectId, `submissions/${submissionId}`, adminToken);

  if (!subDoc.exists || !subDoc.data) {
    return res.status(404).json({ error: "Không tìm thấy bài làm." });
  }

  const sub = subDoc.data;
  const primaryRole = getPrimaryRole(authUser);
  const isAdmin = primaryRole === "admin";
  const isTeacher = primaryRole === "teacher";

  let canStaffAccess = isAdmin;
  if (isTeacher) {
    const teacherDoc = await firestoreGetDoc(
      projectId,
      `users/${authUser.uid}`,
      adminToken
    ).catch(() => ({ exists: false, data: null }));
    const assignedSubjects = Array.isArray(teacherDoc?.data?.assigned_subjects)
      ? teacherDoc.data.assigned_subjects
      : [];
    canStaffAccess = canUserManageSubject(
      { roles: authUser.roles, assigned_subjects: assignedSubjects },
      sub.subject
    );
  }

  if (!canStaffAccess && sub.user_id !== authUser.uid) {
    return res.status(403).json({
      error: "Tài khoản hiện tại không có quyền xem bài làm này."
    });
  }

  if (!sub.answers_locked) {
    return res.status(200).json({
      id: submissionId,
      answers_locked: false,
      show_answers_mode: sub.show_answers_mode || "immediately",
      exam_end_at: sub.exam_end_at || null,
      review: Array.isArray(sub.review) ? sub.review : []
    });
  }

  const showMode = VALID_SHOW_ANSWERS_MODES.includes(sub.show_answers_mode)
    ? sub.show_answers_mode
    : "score_only";
  const endMs = parseIsoTimestampMs(sub.exam_end_at);
  const canUnlockForStudent =
    showMode === "immediately" ||
    (showMode === "after_close" && endMs !== null && Date.now() >= endMs);

  if (canStaffAccess || canUnlockForStudent) {
    const privDoc = await firestoreGetDoc(
      projectId,
      `submissions/${submissionId}/private_review/detail`,
      adminToken
    );
    const fullReview =
      privDoc.exists && Array.isArray(privDoc.data?.review)
        ? privDoc.data.review
        : Array.isArray(sub.review)
          ? sub.review
          : [];
    return res.status(200).json({
      id: submissionId,
      answers_locked: false,
      show_answers_mode: showMode,
      exam_end_at: sub.exam_end_at || null,
      review: fullReview
    });
  }

  return res.status(200).json({
    id: submissionId,
    answers_locked: true,
    show_answers_mode: showMode,
    exam_end_at: sub.exam_end_at || null,
    review: Array.isArray(sub.review) ? sub.review : []
  });
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const submissionId = String(req.query?.submission_id || "").trim();
      if (submissionId) {
        return await handleGetSubmissionReview(req, res, submissionId);
      }
      // Health & security configuration status check (detailed flags require Teacher/Admin auth)
      const hasAuthHeader = Boolean(req?.headers?.authorization || req?.headers?.Authorization);
      if (hasAuthHeader) {
        try {
          const authUser = await verifyAuthUser(req);
          if (isTeacherOrAdminUser(authUser)) {
            return res.status(200).json({
              ok: true,
              serverGradingReady: hasServiceAccount(),
              aiParserReady: Boolean(process.env.GEMINI_API_KEY)
            });
          }
        } catch {
          // Fall through to minimal public health response
        }
      }
      return res.status(200).json({ ok: true });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Phương thức gửi yêu cầu không được hỗ trợ." });
    }

    const authUser = await verifyAuthUser(req);

    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_GRADING_NOT_CONFIGURED",
        error:
          "Hệ thống chấm bài phía máy chủ chưa được kích hoạt. Liên hệ Quản trị viên để bật tính năng này."
      });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const action = body.action === "verify_session" ? "verify_session" : "submit";
    const examId = String(body.exam_id || "").trim();
    if (!examId || examId.length > 128 || examId.includes("/")) {
      return res.status(400).json({
        error: "Mã đề thi không hợp lệ. Tải lại trang và thử lại."
      });
    }

    const adminToken = await getAdminAccessToken();
    const projectId = authUser.projectId;
    const bypassCache = Boolean(body.bypass_cache);

    const bundle = await loadExamBundleCached(projectId, examId, adminToken, {
      needQuestions: action !== "verify_session",
      bypassCache
    });

    if (!bundle || !bundle.examData) {
      return res.status(404).json({
        error: "Không tìm thấy đề thi. Tải lại danh sách đề thi và thử lại."
      });
    }

    const { examData, sessionSecret, mergedQuestions } = bundle;
    const isStaff = isTeacherOrAdminUser(authUser);

    // Enforce session access rules for students (staff can preview/test freely)
    let existingAttemptCount = 0;
    let studentProfile = null;
    const needsProfile =
      action !== "verify_session" ||
      (!isStaff && normalizeTargetClasses(examData.target_classes).length > 0);
    const needsAttemptCheck = !isStaff && Math.floor(Number(examData.max_attempts) || 0) > 0;

    const [userDoc, userSubs] = await Promise.all([
      needsProfile
        ? firestoreGetDoc(projectId, `users/${authUser.uid}`, adminToken).catch(() => ({
            exists: false,
            data: null
          }))
        : Promise.resolve({ exists: false, data: null }),
      needsAttemptCheck
        ? firestoreQueryByField(projectId, "submissions", "user_id", authUser.uid, adminToken, [
            "exam_id"
          ])
        : Promise.resolve([])
    ]);

    studentProfile = userDoc.exists ? userDoc.data : null;

    if (!isStaff) {
      existingAttemptCount = (userSubs || []).filter((d) => d.data?.exam_id === examId).length;

      const hasRoomPin = Boolean(
        examData.has_access_code || String(sessionSecret?.access_code || "").trim()
      );
      const pinNowMs = Date.now();
      let pinRateDocId = "";
      let pinRateRecord = null;
      if (hasRoomPin) {
        pinRateDocId = hashScopedKey("exam_pin", projectId, [authUser.uid, examId]);
        const pinCheck = await checkExamPinRateLimit(projectId, adminToken, pinRateDocId, pinNowMs);
        pinRateRecord = pinCheck.record;
        if (!pinCheck.evalResult.allowed) {
          if (typeof res.setHeader === "function") {
            res.setHeader("Retry-After", String(pinCheck.evalResult.retryAfterSeconds));
          }
          return res.status(429).json({
            code: "PIN_RATE_LIMITED",
            retry_after: pinCheck.evalResult.retryAfterSeconds,
            error: "Bạn đã nhập sai mã phòng thi quá nhiều lần. Vui lòng đợi ít phút rồi thử lại."
          });
        }
      }

      const autoSubmittedReason = body.auto_submitted_reason
        ? String(body.auto_submitted_reason).slice(0, 300)
        : null;

      const accessCheck = validateExamSessionAccess({
        exam: examData,
        sessionSecret,
        studentProfile,
        existingAttemptCount,
        providedAccessCode: body.access_code || "",
        nowMs: pinNowMs,
        isSubmitPhase: action !== "verify_session",
        isAutoSubmitted: Boolean(autoSubmittedReason)
      });

      if (!accessCheck.ok) {
        if (hasRoomPin && accessCheck.code === "INVALID_ACCESS_CODE") {
          await persistExamPinRateLimit(
            projectId,
            adminToken,
            pinRateDocId,
            pinRateRecord,
            "invite_failure",
            pinNowMs
          );
        }
        return res.status(accessCheck.status).json({
          code: accessCheck.code,
          error: accessCheck.error
        });
      }

      if (hasRoomPin && action === "verify_session") {
        await persistExamPinRateLimit(
          projectId,
          adminToken,
          pinRateDocId,
          pinRateRecord,
          "success",
          pinNowMs
        );
      }
    }

    if (action === "verify_session") {
      return res.status(200).json({
        ok: true,
        exam_id: examId,
        existing_attempts: existingAttemptCount,
        max_attempts: Math.max(0, Math.floor(Number(examData.max_attempts) || 0))
      });
    }

    const answers =
      body.answers && typeof body.answers === "object" && !Array.isArray(body.answers)
        ? body.answers
        : {};
    const durationSeconds = Math.max(0, Math.min(86400, Number(body.duration_seconds) || 0));
    const violations = sanitizeViolations(body.violations);
    const violationCount = Math.max(
      0,
      Math.min(100, Number(body.violation_count) || violations.length)
    );
    const autoSubmittedReason = body.auto_submitted_reason
      ? String(body.auto_submitted_reason).slice(0, 300)
      : null;

    const baseGraded = gradeQuestionsGdpt2018Server(mergedQuestions, answers);
    const graded = applyViolationDisqualification(baseGraded, {
      exam: examData,
      violationCount: Math.max(violationCount, violations.length),
      autoSubmittedReason
    });
    const finalAutoReason = graded.auto_submitted_reason;
    const nowMs = Date.now();
    const showAnswersMode = VALID_SHOW_ANSWERS_MODES.includes(examData.show_answers_mode)
      ? examData.show_answers_mode
      : "immediately";
    const examEndAt = examData.end_at || null;
    const { answers_locked, review: publicReview } = redactReviewIfLocked(
      graded.review,
      examData,
      nowMs
    );

    const submissionId = crypto.randomBytes(12).toString("hex");
    const nowDate = new Date(nowMs);

    const studentName = String(studentProfile?.full_name || "").trim().slice(0, 120);
    const studentUsername = String(studentProfile?.username || "").trim().slice(0, 64);
    const studentClass = normalizeClassCode(studentProfile?.class_name || "");

    const submissionPayload = {
      exam_id: examId,
      title: String(examData.title || ""),
      subject: String(examData.subject || ""),
      grade_level: String(examData.grade_level || "12"),
      user_id: authUser.uid,
      student_name: studentName || null,
      student_username: studentUsername || null,
      student_class: studentClass || null,
      answers,
      duration_seconds: durationSeconds,
      violations,
      violation_count: violationCount,
      auto_submitted_reason: finalAutoReason,
      disqualified: Boolean(graded.disqualified),
      original_score: graded.original_score ?? graded.score,
      penalty_percent: Number(graded.penalty_percent) || 0,
      score: graded.score,
      raw_earned: graded.raw_earned,
      raw_max: graded.raw_max,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      graded_by: "server",
      answers_locked,
      show_answers_mode: showAnswersMode,
      exam_end_at: examEndAt,
      breakdown: graded.breakdown,
      review: publicReview,
      created_at: nowDate
    };

    const writes = [
      {
        update: {
          name: firestoreDocName(projectId, `submissions/${submissionId}`),
          fields: toFirestoreFields(submissionPayload)
        },
        currentDocument: { exists: false }
      },
      {
        delete: firestoreDocName(projectId, `drafts/${examId}_${authUser.uid}`)
      }
    ];

    if (answers_locked) {
      writes.push({
        update: {
          name: firestoreDocName(projectId, `submissions/${submissionId}/private_review/detail`),
          fields: toFirestoreFields({
            review: graded.review,
            created_at: nowDate,
            updated_at: nowDate
          })
        },
        currentDocument: { exists: false }
      });
    }

    await firestoreCommitWrites(projectId, writes, adminToken);

    return res.status(200).json({
      id: submissionId,
      score: graded.score,
      original_score: graded.original_score ?? graded.score,
      penalty_percent: Number(graded.penalty_percent) || 0,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      disqualified: Boolean(graded.disqualified),
      auto_submitted_reason: finalAutoReason,
      graded_by: "server",
      answers_locked,
      show_answers_mode: showAnswersMode,
      exam_end_at: examEndAt
    });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("[submit-exam] Error:", err);
    return res.status(500).json({
      error:
        "Chưa gửi được bài làm do kết nối gián đoạn. Câu trả lời đã được lưu nháp; kiểm tra mạng và bấm Nộp bài lại."
    });
  }
}
