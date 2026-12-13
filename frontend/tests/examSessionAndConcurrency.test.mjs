import assert from "node:assert/strict";
import {
  normalizeClassCode,
  normalizeTargetClasses,
  normalizeExamSessionConfig,
  isStudentEligibleForExam,
  validateExamSessionAccess,
  shouldLockSubmissionAnswers,
  redactReviewIfLocked,
  gradeQuestionsGdpt2018Server
} from "../api/_examLogic.js";

function assertBetterWritingCopy(msg) {
  assert.equal(typeof msg, "string");
  assert.ok(msg.length > 0);
  assert.equal(/vui lòng/i.test(msg), false, `Copy must not contain "Vui lòng": ${msg}`);
  assert.equal(/thành công/i.test(msg), false, `Copy must not contain "thành công": ${msg}`);
  assert.equal(msg.includes("!"), false, `Copy must not contain "!": ${msg}`);
}

function runTests() {
  let passed = 0;

  // TEST 1: Class code normalization and matching ("Lớp 12a1" === "12A1", blocks "12A2")
  {
    assert.equal(normalizeClassCode("Lớp 12a1"), "12A1");
    assert.equal(normalizeClassCode("  lớp  12 A 1 "), "12A1");
    assert.equal(normalizeClassCode("lop 11b2"), "11B2");
    assert.deepEqual(normalizeTargetClasses(["Lớp 12a1", "12A1", " 12a2 "]), ["12A1", "12A2"]);

    const exam = { target_classes: ["12A1", "12A3"] };
    assert.equal(isStudentEligibleForExam(exam, "Lớp 12a1"), true);
    assert.equal(isStudentEligibleForExam(exam, "12A2"), false);
    assert.equal(isStudentEligibleForExam(exam, ""), false);
    assert.equal(isStudentEligibleForExam({ target_classes: [] }, ""), true);

    const okRes = validateExamSessionAccess({
      exam,
      studentProfile: { class_name: "Lớp 12a1" }
    });
    assert.equal(okRes.ok, true);

    const blockedClass = validateExamSessionAccess({
      exam,
      studentProfile: { class_name: "12A2" }
    });
    assert.equal(blockedClass.ok, false);
    assert.equal(blockedClass.code, "CLASS_NOT_ALLOWED");
    assertBetterWritingCopy(blockedClass.error);

    const missingClass = validateExamSessionAccess({
      exam,
      studentProfile: { class_name: "" }
    });
    assert.equal(missingClass.ok, false);
    assert.equal(missingClass.code, "CLASS_REQUIRED");
    assertBetterWritingCopy(missingClass.error);

    passed++;
  }

  // TEST 2: Schedule window (start_at, end_at) + 90s manual & 180s auto-submit grace periods
  {
    const startMs = Date.parse("2026-12-15T08:00:00.000Z");
    const endMs = Date.parse("2026-12-15T09:00:00.000Z");
    const exam = {
      start_at: new Date(startMs).toISOString(),
      end_at: new Date(endMs).toISOString()
    };

    // Before start_at -> blocked
    const early = validateExamSessionAccess({
      exam,
      nowMs: startMs - 60_000,
      isSubmitPhase: false
    });
    assert.equal(early.ok, false);
    assert.equal(early.code, "EXAM_NOT_STARTED");
    assertBetterWritingCopy(early.error);

    // Inside window -> allowed
    const during = validateExamSessionAccess({
      exam,
      nowMs: startMs + 10 * 60_000,
      isSubmitPhase: false
    });
    assert.equal(during.ok, true);

    // Entry after end_at (no grace period for entry) -> blocked
    const lateEntry = validateExamSessionAccess({
      exam,
      nowMs: endMs + 10_000,
      isSubmitPhase: false
    });
    assert.equal(lateEntry.ok, false);
    assert.equal(lateEntry.code, "EXAM_CLOSED");
    assertBetterWritingCopy(lateEntry.error);

    // Manual submit +60s after end_at (within 90s grace) -> allowed
    const manualGraceOk = validateExamSessionAccess({
      exam,
      nowMs: endMs + 60_000,
      isSubmitPhase: true,
      isAutoSubmitted: false
    });
    assert.equal(manualGraceOk.ok, true);

    // Manual submit +120s after end_at (past 90s grace) -> blocked
    const manualGraceExpired = validateExamSessionAccess({
      exam,
      nowMs: endMs + 120_000,
      isSubmitPhase: true,
      isAutoSubmitted: false
    });
    assert.equal(manualGraceExpired.ok, false);
    assert.equal(manualGraceExpired.code, "EXAM_CLOSED");

    // Auto-submit +170s after end_at (within 180s grace) -> allowed
    const autoGraceOk = validateExamSessionAccess({
      exam,
      nowMs: endMs + 170_000,
      isSubmitPhase: true,
      isAutoSubmitted: true
    });
    assert.equal(autoGraceOk.ok, true);

    // Auto-submit +190s after end_at (past 180s grace) -> blocked
    const autoGraceExpired = validateExamSessionAccess({
      exam,
      nowMs: endMs + 190_000,
      isSubmitPhase: true,
      isAutoSubmitted: true
    });
    assert.equal(autoGraceExpired.ok, false);
    assert.equal(autoGraceExpired.code, "EXAM_CLOSED");

    passed++;
  }

  // TEST 3: Max attempts & Room PIN enforcement
  {
    const exam = {
      max_attempts: 1,
      has_access_code: true
    };
    const sessionSecret = { access_code: "2468" };

    // Exceeded attempts -> blocked
    const overLimit = validateExamSessionAccess({
      exam,
      sessionSecret,
      existingAttemptCount: 1,
      providedAccessCode: "2468"
    });
    assert.equal(overLimit.ok, false);
    assert.equal(overLimit.code, "MAX_ATTEMPTS_REACHED");
    assertBetterWritingCopy(overLimit.error);

    // Wrong PIN -> blocked
    const wrongPin = validateExamSessionAccess({
      exam,
      sessionSecret,
      existingAttemptCount: 0,
      providedAccessCode: "9999"
    });
    assert.equal(wrongPin.ok, false);
    assert.equal(wrongPin.code, "INVALID_ACCESS_CODE");
    assertBetterWritingCopy(wrongPin.error);

    // Missing PIN -> blocked
    const emptyPin = validateExamSessionAccess({
      exam,
      sessionSecret,
      existingAttemptCount: 0,
      providedAccessCode: ""
    });
    assert.equal(emptyPin.ok, false);
    assert.equal(emptyPin.code, "INVALID_ACCESS_CODE");

    // Valid PIN & attempt 0/1 -> allowed
    const validEntry = validateExamSessionAccess({
      exam,
      sessionSecret,
      existingAttemptCount: 0,
      providedAccessCode: " 2468 "
    });
    assert.equal(validEntry.ok, true);

    passed++;
  }

  // TEST 4: redactReviewIfLocked strips all answer keys before end_at and unlocks after end_at
  {
    const sampleQuestions = [
      {
        id: "q1",
        order_index: 1,
        question_type: "multiple_choice",
        text: "Tính $2 + 2$",
        options: [
          { id: "q1_A", code: "A", text: "3", is_correct: false },
          { id: "q1_B", code: "B", text: "4", is_correct: true }
        ],
        explanation: "Vì $2 + 2 = 4$."
      },
      {
        id: "q2",
        order_index: 2,
        question_type: "true_false",
        text: "Xét mệnh đề:",
        options: [
          { id: "q2_a", code: "a", text: "Đúng", is_correct: true },
          { id: "q2_b", code: "b", text: "Sai", is_correct: false }
        ],
        explanation: "Lời giải Đúng/Sai"
      },
      {
        id: "q3",
        order_index: 3,
        question_type: "short_answer",
        text: "Tìm $x$ biết $2x = 5$.",
        short_answer: "2,5",
        explanation: "$x = 5/2 = 2,5$"
      }
    ];

    const graded = gradeQuestionsGdpt2018Server(sampleQuestions, {
      q1: "B",
      q2: { a: true, b: true },
      q3: "2,5"
    });

    const endMs = Date.parse("2026-12-15T09:00:00.000Z");
    const afterCloseExam = {
      show_answers_mode: "after_close",
      end_at: new Date(endMs).toISOString()
    };

    // Before closing time: locked and zero secrets leaked
    assert.equal(shouldLockSubmissionAnswers(afterCloseExam, endMs - 60_000), true);
    const lockedRes = redactReviewIfLocked(graded.review, afterCloseExam, endMs - 60_000);
    assert.equal(lockedRes.answers_locked, true);
    assert.equal(lockedRes.review.length, 3);

    const serialized = JSON.stringify(lockedRes.review);
    assert.equal(serialized.includes('"is_correct":'), false);
    assert.equal(serialized.includes('"isCorrect":'), false);
    assert.equal(serialized.includes('"correctChoice":'), false);
    assert.equal(serialized.includes('"short_answer":'), false);
    assert.equal(serialized.includes('"explanation":'), false);
    assert.equal(serialized.includes('"correctValue":'), false);
    assert.equal(serialized.includes('"isMatch":'), false);

    // Points earned & student choice are still preserved
    assert.equal(lockedRes.review[0].earned_points, 0.25);
    assert.equal(lockedRes.review[0].studentChoice, "B");
    assert.equal(lockedRes.review[2].earned_points, 0.5);
    assert.equal(lockedRes.review[2].studentChoice, "2,5");

    // At/after closing time: unlocked with full explanations and keys
    assert.equal(shouldLockSubmissionAnswers(afterCloseExam, endMs + 1000), false);
    const unlockedRes = redactReviewIfLocked(graded.review, afterCloseExam, endMs + 1000);
    assert.equal(unlockedRes.answers_locked, false);
    assert.equal(unlockedRes.review[0].correctChoice, "B");
    assert.equal(unlockedRes.review[2].short_answer, "2,5");
    assert.ok(unlockedRes.review[0].explanation);

    // score_only stays locked even after end_at
    const scoreOnlyExam = {
      show_answers_mode: "score_only",
      end_at: new Date(endMs).toISOString()
    };
    const scoreOnlyRes = redactReviewIfLocked(graded.review, scoreOnlyExam, endMs + 3600_000);
    assert.equal(scoreOnlyRes.answers_locked, true);
    assert.equal(JSON.stringify(scoreOnlyRes.review).includes('"explanation":'), false);

    passed++;
  }

  // TEST 5: normalizeExamSessionConfig safe defaults for legacy exams
  {
    const legacy = normalizeExamSessionConfig({});
    assert.equal(legacy.exam_mode, "practice");
    assert.deepEqual(legacy.target_classes, []);
    assert.equal(legacy.start_at, null);
    assert.equal(legacy.end_at, null);
    assert.equal(legacy.max_attempts, 0);
    assert.equal(legacy.has_access_code, false);
    assert.equal(legacy.show_answers_mode, "immediately");
    passed++;
  }

  console.log(`examSessionAndConcurrency.test.mjs: ${passed} test suites passed.`);
}

runTests();
