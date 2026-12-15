import assert from "node:assert/strict";
import {
  splitQuestionForStorage,
  stripQuestionToPublic,
  mergeQuestionsWithAnswerKeys,
  gradeQuestionsGdpt2018Server,
  applyViolationDisqualification,
  sanitizeShortAnswerServer
} from "../api/_examLogic.js";
import {
  toFirestoreValue,
  fromFirestoreValue
} from "../api/_firebaseAdmin.js";

function runTests() {
  let passed = 0;

  // TEST 1: Public question stripping leaks ZERO secret fields (MC, TF, SA)
  {
    const rawQuestions = [
      {
        question_type: "multiple_choice",
        text: "Đạo hàm của $y = x^2$ là:",
        passage: null,
        options: [
          { code: "A", text: "$x$", is_correct: false },
          { code: "B", text: "$2x$", is_correct: true },
          { code: "C", text: "$2$", is_correct: false },
          { code: "D", text: "$x^3$", is_correct: false }
        ],
        explanation: "Áp dụng công thức $(x^n)' = n x^{n-1}$.",
        imageNote: "Ghi chú nội bộ cho giáo viên"
      },
      {
        question_type: "true_false",
        text: "Xét hàm số $f(x) = x^2$.",
        options: [
          { code: "a", text: "$f(0) = 0$", is_correct: true },
          { code: "b", text: "$f(1) = 2$", is_correct: false },
          { code: "c", text: "$f(-1) = 1$", is_correct: true },
          { code: "d", text: "Đồng biến trên $\\mathbb{R}$", is_correct: false }
        ],
        explanation: "Lời giải chi tiết phần Đúng/Sai"
      },
      {
        question_type: "short_answer",
        text: "Tìm nghiệm $2x + 5 = 0$.",
        short_answer: "-2,5",
        explanation: "$x = -5/2 = -2,5$"
      }
    ];

    rawQuestions.forEach((raw, idx) => {
      const qId = `q_${idx + 1}`;
      const { publicQuestion, answerKey } = splitQuestionForStorage(raw, qId, idx + 1);

      assert.equal("is_correct" in publicQuestion, false);
      assert.equal("short_answer" in publicQuestion, false);
      assert.equal("explanation" in publicQuestion, false);
      assert.equal("imageNote" in publicQuestion, false);
      assert.equal("image_note" in publicQuestion, false);
      assert.equal("options_key" in publicQuestion, false);

      for (const opt of publicQuestion.options) {
        assert.equal("is_correct" in opt, false, `Option ${opt.code} must not contain is_correct`);
        assert.deepEqual(Object.keys(opt).sort(), ["code", "id", "text"]);
      }

      const serialized = JSON.stringify(publicQuestion);
      assert.equal(serialized.includes('"is_correct":'), false);
      assert.equal(serialized.includes('"short_answer":'), false);
      assert.equal(serialized.includes('"explanation":'), false);
      assert.equal(serialized.includes('"imageNote":'), false);

      // Answer key retains all secret data
      if (raw.question_type === "short_answer") {
        assert.equal(answerKey.short_answer, "-2,5");
      } else {
        assert.equal(answerKey.options_key.length, 4);
      }
      assert.ok(answerKey.explanation);
    });

    passed++;
  }

  // TEST 2: mergeQuestionsWithAnswerKeys reconstructs separated docs AND supports legacy docs
  {
    const rawMc = {
      question_type: "multiple_choice",
      text: "Câu 1",
      options: [
        { code: "A", text: "1", is_correct: false },
        { code: "B", text: "2", is_correct: true },
        { code: "C", text: "3", is_correct: false },
        { code: "D", text: "4", is_correct: false }
      ],
      explanation: "Đáp án B"
    };
    const { publicQuestion, answerKey } = splitQuestionForStorage(rawMc, "q1", 1);

    // Separated mode
    const merged = mergeQuestionsWithAnswerKeys(
      [{ id: "q1", ...publicQuestion }],
      { q1: answerKey }
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].options.find((o) => o.code === "B").is_correct, true);
    assert.equal(merged[0].options.find((o) => o.code === "A").is_correct, false);
    assert.equal(merged[0].explanation, "Đáp án B");

    // Legacy fallback mode (answerKeysById empty, secrets still inside public doc)
    const legacyMerged = mergeQuestionsWithAnswerKeys(
      [{ id: "q_old", ...rawMc }],
      {}
    );
    assert.equal(legacyMerged[0].options.find((o) => o.code === "B").is_correct, true);
    assert.equal(legacyMerged[0].explanation, "Đáp án B");

    passed++;
  }

  // TEST 3: GDPT 2018 3-part grading (0.25 MC, progressive TF 0.1/0.25/0.5/1.0, 0.5 SA with comma & dot)
  {
    const questions = [
      // Part I: 2 MC questions (0.25 each -> max 0.5)
      {
        id: "mc1",
        order_index: 1,
        question_type: "multiple_choice",
        text: "MC 1",
        options: [
          { id: "mc1_opt_A", code: "A", text: "A", is_correct: true },
          { id: "mc1_opt_B", code: "B", text: "B", is_correct: false }
        ]
      },
      {
        id: "mc2",
        order_index: 2,
        question_type: "multiple_choice",
        text: "MC 2",
        options: [
          { id: "mc2_opt_A", code: "A", text: "A", is_correct: false },
          { id: "mc2_opt_B", code: "B", text: "B", is_correct: true }
        ]
      },
      // Part II: 4 TF questions testing 1, 2, 3, and 4 correct statements (max 4.0)
      ...["tf1", "tf2", "tf3", "tf4"].map((id, i) => ({
        id,
        order_index: 3 + i,
        question_type: "true_false",
        text: `TF ${i + 1}`,
        options: [
          { id: `${id}_opt_a`, code: "a", text: "a", is_correct: true },
          { id: `${id}_opt_b`, code: "b", text: "b", is_correct: false },
          { id: `${id}_opt_c`, code: "c", text: "c", is_correct: true },
          { id: `${id}_opt_d`, code: "d", text: "d", is_correct: false }
        ]
      })),
      // Part III: 2 SA questions (0.5 each -> max 1.0)
      {
        id: "sa1",
        order_index: 7,
        question_type: "short_answer",
        text: "SA 1 (comma key, dot student)",
        short_answer: "-2,5"
      },
      {
        id: "sa2",
        order_index: 8,
        question_type: "short_answer",
        text: "SA 2 (dot key, comma student)",
        short_answer: "7.35"
      }
    ];

    const answers = {
      mc1: "A", // by code -> correct (+0.25)
      mc2: "mc2_opt_B", // by id -> correct (+0.25)
      tf1: { a: true, b: true, c: false, d: true }, // 1 correct -> +0.1
      tf2: { a: true, b: false, c: false, d: true }, // 2 correct -> +0.25
      tf3: { a: true, b: false, c: true, d: true }, // 3 correct -> +0.5
      tf4: { tf4_opt_a: true, tf4_opt_b: false, tf4_opt_c: true, tf4_opt_d: false }, // 4 correct by id -> +1.0
      sa1: "-2.5", // dot matches comma key "-2,5" -> +0.5
      sa2: "7,35" // comma matches dot key "7.35" -> +0.5
    };

    const res = gradeQuestionsGdpt2018Server(questions, answers);

    assert.equal(res.breakdown.multiple_choice.earned, 0.5);
    assert.equal(res.breakdown.multiple_choice.max, 0.5);
    assert.equal(res.breakdown.multiple_choice.count, 2);

    assert.equal(res.breakdown.true_false.earned, 1.85); // 0.1 + 0.25 + 0.5 + 1.0
    assert.equal(res.breakdown.true_false.max, 4.0);
    assert.equal(res.breakdown.true_false.count, 4);

    assert.equal(res.breakdown.short_answer.earned, 1.0);
    assert.equal(res.breakdown.short_answer.max, 1.0);
    assert.equal(res.breakdown.short_answer.count, 2);

    assert.equal(res.raw_earned, 3.35);
    assert.equal(res.raw_max, 5.5);
    assert.equal(res.score, Math.round((3.35 / 5.5) * 10 * 100) / 100); // 6.09
    assert.equal(res.total_questions, 8);
    assert.equal(res.correct_count, 5); // mc1, mc2, tf4, sa1, sa2

    // Verify review item shapes for Student UI compatibility
    const tf4Review = res.review.find((r) => r.id === "tf4");
    assert.equal(tf4Review.isCorrect, true);
    assert.equal(tf4Review.matchedCount, 4);
    assert.equal(tf4Review.totalStatements, 4);
    assert.equal(tf4Review.statements.length, 4);

    passed++;
  }

  // TEST 4: Short answer sanitizer & Firestore REST value roundtrip
  {
    assert.equal(sanitizeShortAnswerServer("  -2,50 "), "-2,5");
    assert.equal(sanitizeShortAnswerServer("1990"), "1990");
    assert.equal(sanitizeShortAnswerServer("abc-3.4xyz"), "-3.4");

    const sample = {
      exam_id: "ex_123",
      score: 8.75,
      correct_count: 14,
      graded_by: "server",
      auto_submitted_reason: null,
      flags: [true, false],
      nested: { a: 1, b: "ok" }
    };
    const fv = toFirestoreValue(sample);
    const decoded = fromFirestoreValue(fv);
    assert.deepEqual(decoded, sample);

    // Strip helper removes secrets from pre-existing legacy docs
    const stripped = stripQuestionToPublic(
      {
        text: "Câu hỏi",
        question_type: "short_answer",
        short_answer: "42",
        explanation: "Bí mật",
        imageNote: "Ghi chú",
        options: []
      },
      "q_legacy",
      5
    );
    assert.equal("short_answer" in stripped, false);
    assert.equal("explanation" in stripped, false);
    assert.equal("imageNote" in stripped, false);
    assert.equal(stripped.order_index, 5);

    passed++;
  }

  // TEST 5: Violation penalty tiers (1 -> -25%, 2 -> -50%, >= 3 -> 0 score / disqualified)
  {
    const perfectQuestions = [
      {
        id: "q1",
        question_type: "multiple_choice",
        text: "2 + 2 = ?",
        options: [
          { id: "o1", code: "A", text: "4", is_correct: true },
          { id: "o2", code: "B", text: "5", is_correct: false }
        ]
      }
    ];
    const baseGraded = gradeQuestionsGdpt2018Server(perfectQuestions, { q1: "A" });
    assert.equal(baseGraded.score, 10);
    assert.equal(baseGraded.correct_count, 1);

    const proctoredExam = { anti_cheat_enabled: true, max_violations: 3 };

    // 0 violations -> full score (10)
    const zeroViol = applyViolationDisqualification(baseGraded, {
      exam: proctoredExam,
      violationCount: 0,
      autoSubmittedReason: null
    });
    assert.equal(zeroViol.disqualified, false);
    assert.equal(zeroViol.penalty_percent, 0);
    assert.equal(zeroViol.original_score, 10);
    assert.equal(zeroViol.score, 10);

    // 1 violation -> -25% score (7.5)
    const oneViol = applyViolationDisqualification(baseGraded, {
      exam: proctoredExam,
      violationCount: 1,
      autoSubmittedReason: null
    });
    assert.equal(oneViol.disqualified, false);
    assert.equal(oneViol.penalty_percent, 25);
    assert.equal(oneViol.original_score, 10);
    assert.equal(oneViol.score, 7.5);
    assert.equal(oneViol.correct_count, 1);

    // 2 violations -> -50% score (5.0)
    const twoViol = applyViolationDisqualification(baseGraded, {
      exam: proctoredExam,
      violationCount: 2,
      autoSubmittedReason: null
    });
    assert.equal(twoViol.disqualified, false);
    assert.equal(twoViol.penalty_percent, 50);
    assert.equal(twoViol.original_score, 10);
    assert.equal(twoViol.score, 5);
    assert.equal(twoViol.correct_count, 1);

    // 3 violations -> DISQUALIFIED (0 score)
    const threeViol = applyViolationDisqualification(baseGraded, {
      exam: proctoredExam,
      violationCount: 3,
      autoSubmittedReason: null
    });
    assert.equal(threeViol.disqualified, true);
    assert.equal(threeViol.penalty_percent, 100);
    assert.equal(threeViol.original_score, 10);
    assert.equal(threeViol.score, 0);
    assert.equal(threeViol.raw_earned, 0);
    assert.equal(threeViol.correct_count, 0);
    assert.equal(threeViol.auto_submitted_reason, "violation_limit");
    assert.equal(threeViol.breakdown.multiple_choice.earned, 0);
    assert.equal(threeViol.review[0].earnedPoints, 0);

    // Explicit auto_submitted_reason === "violation_limit" -> DISQUALIFIED (0 score)
    const explicitCancel = applyViolationDisqualification(baseGraded, {
      exam: { anti_cheat_enabled: true },
      violationCount: 3,
      autoSubmittedReason: "violation_limit"
    });
    assert.equal(explicitCancel.disqualified, true);
    assert.equal(explicitCancel.penalty_percent, 100);
    assert.equal(explicitCancel.score, 0);

    // Non-proctored exam with normal submit -> keeps score
    const normalSubmit = applyViolationDisqualification(baseGraded, {
      exam: { anti_cheat_enabled: false },
      violationCount: 0,
      autoSubmittedReason: null
    });
    assert.equal(normalSubmit.disqualified, false);
    assert.equal(normalSubmit.penalty_percent, 0);
    assert.equal(normalSubmit.score, 10);

    passed++;
  }

  console.log(`PASS: ${passed} security & GDPT 2018 grading test suites passed.`);
}

runTests();
