/**
 * Pure isomorphic module for GDPT 2018 exam security (public/secret splitting),
 * merging questions with answer keys, and server-side grading.
 *
 * No Node-only or browser-only dependencies so it can be imported by:
 * - Vercel Serverless APIs (frontend/api/submit-exam.js)
 * - Frontend service helpers (frontend/src/services/firebaseApi.js)
 * - Node unit tests (frontend/tests/examSecurityAndGrading.test.mjs)
 */

const TF_POINTS = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1.0 };

export function sanitizeShortAnswerServer(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "");
  let out = "";
  let hasDecimal = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "-" && out.length === 0) {
      out += ch;
    } else if (ch >= "0" && ch <= "9") {
      out += ch;
    } else if ((ch === "," || ch === ".") && !hasDecimal && out.length > 0 && out !== "-") {
      out += ch;
      hasDecimal = true;
    }
    if (out.length >= 4) break;
  }
  return out;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function defaultPointsForType(qType) {
  if (qType === "true_false") return 1.0;
  if (qType === "short_answer") return 0.5;
  return 0.25;
}

function defaultOptionCode(qType, idx) {
  if (qType === "true_false") {
    return ["a", "b", "c", "d"][idx] || String.fromCharCode(97 + idx);
  }
  return ["A", "B", "C", "D"][idx] || String.fromCharCode(65 + idx);
}

/**
 * Strips all secret fields from a question object so it is 100% safe
 * to store in `exams/{examId}/questions/{qId}` and send to students.
 */
export function stripQuestionToPublic(rawQ, qId = "", orderIndex = null) {
  const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawQ?.question_type)
    ? rawQ.question_type
    : "multiple_choice";

  const svg = rawQ?.svgCode || rawQ?.svg_code || null;
  const imgRaw = rawQ?.imageUrl || rawQ?.image_url || "";
  const img = /^https?:\/\//i.test(String(imgRaw).trim()) ? String(imgRaw).trim().slice(0, 2048) : null;
  const passageText = rawQ?.passage ? String(rawQ.passage).trim().slice(0, 30000) : "";

  const publicOptions =
    qType === "short_answer"
      ? []
      : (Array.isArray(rawQ?.options) ? rawQ.options : []).map((o, idx) => {
          const code = o?.code || defaultOptionCode(qType, idx);
          return {
            id: o?.id || (qId ? `${qId}_opt_${code}` : `opt_${code}_${idx}`),
            code,
            text: String(o?.text ?? "")
          };
        });

  const out = {
    order_index: orderIndex !== null ? Number(orderIndex) : Number(rawQ?.order_index) || 0,
    question_type: qType,
    points: Number(rawQ?.points) || defaultPointsForType(qType),
    text: String(rawQ?.text ?? "").trim(),
    options: publicOptions,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img
  };
  if (passageText) {
    out.passage = passageText;
  }
  return out;
}

/**
 * Extracts only the secret answer/explanation fields to store in
 * `exams/{examId}/answer_keys/{qId}` (Teacher/Admin/Server only).
 */
export function extractAnswerKeyFromQuestion(rawQ, qId = "") {
  const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawQ?.question_type)
    ? rawQ.question_type
    : "multiple_choice";

  const note = rawQ?.imageNote ?? rawQ?.image_note ?? null;

  const optionsKey =
    qType === "short_answer"
      ? []
      : (Array.isArray(rawQ?.options) ? rawQ.options : []).map((o, idx) => {
          const code = o?.code || defaultOptionCode(qType, idx);
          return {
            id: o?.id || (qId ? `${qId}_opt_${code}` : `opt_${code}_${idx}`),
            code,
            is_correct: Boolean(o?.is_correct)
          };
        });

  return {
    question_type: qType,
    options_key: optionsKey,
    short_answer:
      qType === "short_answer" ? sanitizeShortAnswerServer(rawQ?.short_answer || "") || null : null,
    explanation: rawQ?.explanation ? String(rawQ.explanation).trim() : null,
    imageNote: note ? String(note).trim() : null,
    image_note: note ? String(note).trim() : null
  };
}

/**
 * Splits a raw question into `{ publicQuestion, answerKey }`.
 */
export function splitQuestionForStorage(rawQ, qId = "", orderIndex = null) {
  return {
    publicQuestion: stripQuestionToPublic(rawQ, qId, orderIndex),
    answerKey: extractAnswerKeyFromQuestion(rawQ, qId)
  };
}

/**
 * Merges public questions (`exams/{examId}/questions`) with secret answer keys
 * (`exams/{examId}/answer_keys`). Falls back to legacy fields inside `questions`
 * if an exam was created before security separation.
 */
export function mergeQuestionsWithAnswerKeys(publicQuestions, answerKeysById = {}) {
  const list = Array.isArray(publicQuestions) ? publicQuestions : [];
  const keyMap =
    answerKeysById instanceof Map
      ? Object.fromEntries(answerKeysById.entries())
      : answerKeysById || {};

  return list.map((q) => {
    const qId = q.id;
    const key = qId ? keyMap[qId] : null;
    const qType = q.question_type || key?.question_type || "multiple_choice";
    const keyOpts = Array.isArray(key?.options_key) ? key.options_key : null;

    const mergedOptions = (Array.isArray(q.options) ? q.options : []).map((o, idx) => {
      const code = o.code || defaultOptionCode(qType, idx);
      const id = o.id || `${qId || "q"}_opt_${code}`;
      let isCorrect = Boolean(o.is_correct);
      if (keyOpts) {
        const matched =
          keyOpts.find((ko) => ko.id && ko.id === id) ||
          keyOpts.find((ko) => ko.code && String(ko.code) === String(code));
        isCorrect = Boolean(matched?.is_correct);
      }
      return {
        id,
        code,
        text: o.text || "",
        is_correct: isCorrect
      };
    });

    const svg = q.svgCode ?? q.svg_code ?? null;
    const img = q.imageUrl ?? q.image_url ?? null;
    const note =
      key?.imageNote ?? key?.image_note ?? q.imageNote ?? q.image_note ?? null;

    return {
      id: qId,
      order_index: Number(q.order_index) || 0,
      question_type: qType,
      points: Number(q.points) || defaultPointsForType(qType),
      passage: q.passage ?? null,
      text: q.text || "",
      options: mergedOptions,
      short_answer: key ? (key.short_answer ?? null) : (q.short_answer ?? null),
      explanation: key ? (key.explanation ?? null) : (q.explanation ?? null),
      svgCode: svg,
      svg_code: svg,
      imageUrl: img,
      image_url: img,
      imageNote: note,
      image_note: note
    };
  });
}

/**
 * Grades student answers against merged questions using official GDPT 2018 rules:
 * - Part I (multiple_choice): 0.25 pts / question
 * - Part II (true_false): 1 correct -> 0.1, 2 -> 0.25, 3 -> 0.5, 4 -> 1.0
 * - Part III (short_answer): 0.5 pts / question (normalizes ',' and '.')
 */
export function gradeQuestionsGdpt2018Server(mergedQuestions, answers = {}) {
  const questions = Array.isArray(mergedQuestions) ? mergedQuestions : [];
  const safeAnswers = answers && typeof answers === "object" ? answers : {};

  let rawEarned = 0;
  let rawMax = 0;
  let totalCorrectQuestions = 0;

  const breakdown = {
    multiple_choice: { earned: 0, max: 0, count: 0 },
    true_false: { earned: 0, max: 0, count: 0 },
    short_answer: { earned: 0, max: 0, count: 0 }
  };

  const review = questions.map((q) => {
    const qType = ["multiple_choice", "true_false", "short_answer"].includes(q.question_type)
      ? q.question_type
      : "multiple_choice";
    const ans = safeAnswers[q.id];

    let earned = 0;
    let maxPts = defaultPointsForType(qType);
    let isCorrect = false;
    let correctSubCount = 0;
    let studentChoice = null;
    let correctChoice = null;
    let statements = undefined;

    if (qType === "multiple_choice") {
      maxPts = 0.25;
      const opts = Array.isArray(q.options) ? q.options : [];
      const correctOpt = opts.find((o) => Boolean(o.is_correct));
      correctChoice = correctOpt ? correctOpt.code : null;

      if (ans !== undefined && ans !== null && String(ans).trim() !== "") {
        const ansStr = String(ans).trim();
        const chosenOpt =
          opts.find((o) => String(o.id) === ansStr) ||
          opts.find((o) => String(o.code).toUpperCase() === ansStr.toUpperCase());
        studentChoice = chosenOpt ? chosenOpt.code : ansStr;
        isCorrect = Boolean(
          correctOpt &&
            (ansStr === String(correctOpt.id) ||
              ansStr.toUpperCase() === String(correctOpt.code).toUpperCase())
        );
      }
      earned = isCorrect ? 0.25 : 0;
    } else if (qType === "true_false") {
      maxPts = 1.0;
      const opts = Array.isArray(q.options) ? q.options : [];
      const stuMap = ans && typeof ans === "object" && !Array.isArray(ans) ? ans : {};

      statements = opts.map((opt) => {
        const stuVal =
          typeof stuMap[opt.id] === "boolean"
            ? stuMap[opt.id]
            : typeof stuMap[opt.code] === "boolean"
              ? stuMap[opt.code]
              : typeof stuMap[String(opt.code || "").toLowerCase()] === "boolean"
                ? stuMap[String(opt.code || "").toLowerCase()]
                : null;
        const correctVal = Boolean(opt.is_correct);
        const isMatch = stuVal !== null && stuVal === correctVal;
        if (isMatch) correctSubCount += 1;
        return {
          code: opt.code,
          text: opt.text || "",
          studentValue: stuVal,
          correctValue: correctVal,
          isMatch
        };
      });

      earned = TF_POINTS[correctSubCount] ?? 0;
      isCorrect = opts.length > 0 && correctSubCount === opts.length;
    } else {
      maxPts = 0.5;
      const stuRaw = ans !== undefined && ans !== null ? String(ans).trim() : "";
      const keyRaw = q.short_answer !== undefined && q.short_answer !== null ? String(q.short_answer).trim() : "";
      studentChoice = stuRaw || null;
      correctChoice = keyRaw || null;

      const stuNorm = sanitizeShortAnswerServer(stuRaw).replace(",", ".");
      const keyNorm = sanitizeShortAnswerServer(keyRaw).replace(",", ".");
      isCorrect = Boolean(stuNorm && keyNorm && stuNorm === keyNorm);
      earned = isCorrect ? 0.5 : 0;
    }

    if (isCorrect) totalCorrectQuestions += 1;

    rawEarned += earned;
    rawMax += maxPts;
    breakdown[qType].earned = round2(breakdown[qType].earned + earned);
    breakdown[qType].max = round2(breakdown[qType].max + maxPts);
    breakdown[qType].count += 1;

    const reviewItem = {
      id: q.id,
      order_index: Number(q.order_index) || 0,
      question_type: qType,
      passage: q.passage ?? null,
      text: q.text || "",
      options: q.options || [],
      short_answer: q.short_answer ?? null,
      explanation: q.explanation ?? null,
      svgCode: q.svgCode ?? q.svg_code ?? null,
      imageUrl: q.imageUrl ?? q.image_url ?? null,
      student_answer: ans ?? null,
      studentChoice,
      correctChoice,
      earned_points: earned,
      earnedPoints: earned,
      max_points: maxPts,
      maxPoints: maxPts,
      is_correct: isCorrect,
      isCorrect,
      correct_sub_count: correctSubCount
    };

    if (qType === "true_false") {
      reviewItem.statements = statements;
      reviewItem.matchedCount = correctSubCount;
      reviewItem.totalStatements = statements.length;
    }

    return reviewItem;
  });

  const score = rawMax > 0 ? round2((rawEarned / rawMax) * 10) : 0;

  return {
    score,
    raw_earned: round2(rawEarned),
    raw_max: round2(rawMax),
    correct_count: totalCorrectQuestions,
    total_questions: questions.length,
    breakdown,
    review
  };
}

/**
 * Áp dụng quy chế kỷ luật vi phạm phòng thi:
 * - 1 lần vi phạm: trừ 25% số điểm.
 * - 2 lần vi phạm: trừ 50% số điểm.
 * - Từ 3 lần vi phạm trở lên (hoặc `auto_submitted_reason === "violation_limit"`):
 *   tự động hủy bài thi và chấm 0 điểm (trừ 100%).
 */
export function applyViolationDisqualification(
  graded,
  { exam = null, violationCount = 0, autoSubmittedReason = null } = {}
) {
  const safeReason = autoSubmittedReason ? String(autoSubmittedReason).trim() : null;
  const maxViolations =
    Number(exam?.max_violations) > 0 ? Math.floor(Number(exam.max_violations)) : 3;
  const count = Math.max(0, Math.floor(Number(violationCount) || 0));
  const antiCheatEnabled = Boolean(exam?.anti_cheat_enabled);

  const originalScore = round2(Number(graded?.score) || 0);
  const originalRawEarned = round2(Number(graded?.raw_earned) || 0);

  const disqualified =
    safeReason === "violation_limit" ||
    (antiCheatEnabled && count >= Math.min(3, maxViolations));

  if (disqualified) {
    const zeroBreakdown = {};
    for (const [k, part] of Object.entries(graded?.breakdown || {})) {
      zeroBreakdown[k] = {
        ...part,
        earned: 0,
        correct: 0
      };
    }

    const zeroReview = Array.isArray(graded?.review)
      ? graded.review.map((item) => ({
          ...item,
          earned_points: 0,
          earnedPoints: 0
        }))
      : [];

    return {
      ...graded,
      original_score: originalScore,
      penalty_percent: 100,
      score: 0,
      raw_earned: 0,
      correct_count: 0,
      breakdown: zeroBreakdown,
      review: zeroReview,
      disqualified: true,
      auto_submitted_reason: "violation_limit"
    };
  }

  let penaltyPercent = 0;
  if (antiCheatEnabled && count === 1) {
    penaltyPercent = 25;
  } else if (antiCheatEnabled && count === 2) {
    penaltyPercent = 50;
  }

  if (penaltyPercent > 0) {
    const multiplier = (100 - penaltyPercent) / 100;
    return {
      ...graded,
      original_score: originalScore,
      penalty_percent: penaltyPercent,
      score: round2(originalScore * multiplier),
      raw_earned: round2(originalRawEarned * multiplier),
      disqualified: false,
      auto_submitted_reason: safeReason
    };
  }

  return {
    ...graded,
    original_score: originalScore,
    penalty_percent: 0,
    disqualified: false,
    auto_submitted_reason: safeReason
  };
}

// ===============================================================
// Stage 3: Exam Session Scheduling, Class Assignment, PIN & Answer Lock
// ===============================================================

export const VALID_EXAM_MODES = ["practice", "official"];
export const VALID_SHOW_ANSWERS_MODES = ["immediately", "after_close", "score_only"];

/**
 * Normalizes a class code so variations like "Lớp 12a1", "lop 12 A 1", "12a1"
 * all resolve cleanly to "12A1".
 */
export function normalizeClassCode(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  s = s.replace(/^l[oóòỏõọôốồổỗộơớờởỡợ]p\s+/i, "");
  s = s.replace(/\s+/g, "").toUpperCase();
  return s.slice(0, 32);
}

/**
 * Normalizes an array (or comma/newline-separated string) of class codes.
 * Deduplicates and caps at 100 entries.
 */
export function normalizeTargetClasses(rawList) {
  const arr = Array.isArray(rawList)
    ? rawList
    : typeof rawList === "string"
      ? rawList.split(/[,;\n]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const code = normalizeClassCode(item);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeAccessCode(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "").trim().slice(0, 32);
  return s || null;
}

export function parseIsoTimestampMs(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (raw instanceof Date) {
    const t = raw.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof raw?.toDate === "function") {
    const t = raw.toDate().getTime();
    return Number.isFinite(t) ? t : null;
  }
  const parsed = Date.parse(String(raw).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeExamSessionConfig(raw = {}) {
  const exam_mode = VALID_EXAM_MODES.includes(raw?.exam_mode) ? raw.exam_mode : "practice";
  const target_classes = normalizeTargetClasses(raw?.target_classes);
  const startMs = parseIsoTimestampMs(raw?.start_at);
  const endMs = parseIsoTimestampMs(raw?.end_at);
  const start_at = startMs !== null ? new Date(startMs).toISOString() : null;
  const end_at = endMs !== null ? new Date(endMs).toISOString() : null;
  const maxRaw = Math.floor(Number(raw?.max_attempts));
  const max_attempts = Number.isFinite(maxRaw) ? Math.max(0, Math.min(50, maxRaw)) : 0;
  const has_access_code = Boolean(raw?.has_access_code);
  const show_answers_mode = VALID_SHOW_ANSWERS_MODES.includes(raw?.show_answers_mode)
    ? raw.show_answers_mode
    : "immediately";

  return {
    exam_mode,
    target_classes,
    start_at,
    end_at,
    max_attempts,
    has_access_code,
    show_answers_mode
  };
}

/**
 * Formats an ISO timestamp as "HH:mm, DD/MM/YYYY" using Intl.DateTimeFormat.
 */
export function formatSessionDateTimeVi(isoOrDate) {
  const ms = parseIsoTimestampMs(isoOrDate);
  if (ms === null) return "";
  try {
    const d = new Date(ms);
    const parts = new Intl.DateTimeFormat("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour12: false
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type)?.value || "";
    return `${get("hour")}:${get("minute")}, ${get("day")}/${get("month")}/${get("year")}`;
  } catch {
    return String(isoOrDate || "");
  }
}

export function isStudentEligibleForExam(exam, studentClassName) {
  const targets = normalizeTargetClasses(exam?.target_classes);
  if (targets.length === 0) return true;
  const studentCode = normalizeClassCode(studentClassName);
  if (!studentCode) return false;
  return targets.includes(studentCode);
}

/**
 * Pure validator for exam session access (both pre-entry `verify_session` and `submit`).
 *
 * Grace periods on submit phase:
 * - Manual submit: +90s after end_at
 * - Auto-submitted (timeout / violation): +180s after end_at
 */
export function validateExamSessionAccess({
  exam,
  sessionSecret = null,
  studentProfile = null,
  existingAttemptCount = 0,
  providedAccessCode = "",
  nowMs = Date.now(),
  isSubmitPhase = false,
  isAutoSubmitted = false
}) {
  const targets = normalizeTargetClasses(exam?.target_classes);
  if (targets.length > 0) {
    const studentCode = normalizeClassCode(studentProfile?.class_name);
    if (!studentCode) {
      return {
        ok: false,
        status: 403,
        code: "CLASS_REQUIRED",
        error:
          "Đề thi này chỉ giao cho các lớp cụ thể. Cập nhật lớp trong Hồ sơ học sinh để tiếp tục."
      };
    }
    if (!targets.includes(studentCode)) {
      return {
        ok: false,
        status: 403,
        code: "CLASS_NOT_ALLOWED",
        error: "Đề thi này không giao cho lớp của bạn. Chọn đề thi khác phù hợp với lớp."
      };
    }
  }

  const startMs = parseIsoTimestampMs(exam?.start_at);
  if (startMs !== null && nowMs < startMs) {
    return {
      ok: false,
      status: 403,
      code: "EXAM_NOT_STARTED",
      error: `Ca thi chưa bắt đầu. Quay lại vào lúc ${formatSessionDateTimeVi(exam.start_at)} để làm bài.`
    };
  }

  const endMs = parseIsoTimestampMs(exam?.end_at);
  const graceMs = isSubmitPhase ? (isAutoSubmitted ? 180_000 : 90_000) : 0;
  if (endMs !== null && nowMs > endMs + graceMs) {
    return {
      ok: false,
      status: 403,
      code: "EXAM_CLOSED",
      error: `Ca thi đã đóng vào lúc ${formatSessionDateTimeVi(exam.end_at)}. Liên hệ giáo viên nếu cần mở lại ca thi.`
    };
  }

  const maxAttempts = Math.max(0, Math.min(50, Math.floor(Number(exam?.max_attempts) || 0)));
  const usedAttempts = Math.max(0, Math.floor(Number(existingAttemptCount) || 0));
  if (maxAttempts > 0 && usedAttempts >= maxAttempts) {
    return {
      ok: false,
      status: 403,
      code: "MAX_ATTEMPTS_REACHED",
      error: `Bạn đã hoàn thành đủ số lượt làm bài của đề thi này (${usedAttempts}/${maxAttempts} lượt). Mở Kết quả đã thi để xem điểm.`
    };
  }

  const expectedCode = normalizeAccessCode(sessionSecret?.access_code);
  const requiresPin = Boolean(exam?.has_access_code) || Boolean(expectedCode);
  if (requiresPin && expectedCode) {
    const provided = normalizeAccessCode(providedAccessCode);
    if (!provided || provided.toUpperCase() !== expectedCode.toUpperCase()) {
      return {
        ok: false,
        status: 403,
        code: "INVALID_ACCESS_CODE",
        error: "Mã PIN phòng thi chưa đúng. Kiểm tra lại mã do giám thị cung cấp rồi nhập lại."
      };
    }
  }

  return { ok: true, status: 200, code: "OK", error: null };
}

/**
 * Determines whether answers & explanations should currently be hidden for a student.
 */
export function shouldLockSubmissionAnswers(exam, nowMs = Date.now()) {
  const mode = VALID_SHOW_ANSWERS_MODES.includes(exam?.show_answers_mode)
    ? exam.show_answers_mode
    : "immediately";
  if (mode === "score_only") return true;
  if (mode === "after_close") {
    const endMs = parseIsoTimestampMs(exam?.end_at);
    if (endMs !== null && nowMs < endMs) return true;
  }
  return false;
}

/**
 * Strips all secret answer keys (`is_correct`, `short_answer`, `explanation`,
 * `correctChoice`, `correctValue`, `isMatch`) from a graded review array when
 * the exam's answer disclosure policy is locked.
 */
export function redactReviewIfLocked(review, exam, nowMs = Date.now()) {
  const list = Array.isArray(review) ? review : [];
  const locked = shouldLockSubmissionAnswers(exam, nowMs);
  if (!locked) {
    return {
      answers_locked: false,
      review: list
    };
  }

  const redacted = list.map((item) => {
    const qType = item?.question_type || "multiple_choice";
    const safeOptions = (Array.isArray(item?.options) ? item.options : []).map((o) => ({
      id: o.id,
      code: o.code,
      text: o.text || ""
    }));

    const out = {
      id: item.id,
      order_index: Number(item.order_index) || 0,
      question_type: qType,
      passage: item.passage ?? null,
      text: item.text || "",
      options: safeOptions,
      svgCode: item.svgCode ?? null,
      imageUrl: item.imageUrl ?? null,
      student_answer: item.student_answer ?? null,
      studentChoice: item.studentChoice ?? null,
      earned_points: item.earned_points ?? item.earnedPoints ?? 0,
      earnedPoints: item.earnedPoints ?? item.earned_points ?? 0,
      max_points: item.max_points ?? item.maxPoints ?? 0,
      maxPoints: item.maxPoints ?? item.max_points ?? 0
    };

    if (qType === "true_false") {
      out.statements = (Array.isArray(item.statements) ? item.statements : []).map((s) => ({
        code: s.code,
        text: s.text || "",
        studentValue: s.studentValue ?? null
      }));
      out.totalStatements = out.statements.length;
    }

    return out;
  });

  return {
    answers_locked: true,
    review: redacted
  };
}
