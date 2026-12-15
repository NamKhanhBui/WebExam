import assert from "node:assert/strict";
import {
  chunkQuestionsForSolving,
  applyAiSolvedAnswersToQuestions,
  normalizeSolvedShortAnswer
} from "../api/_aiSolverLogic.js";

// ===============================================================
// Suite 1: chunkQuestionsForSolving
// ===============================================================
{
  const items = Array.from({ length: 12 }, (_, i) => ({ index: i, text: `Q${i}` }));
  const batches = chunkQuestionsForSolving(items, 5);
  assert.equal(batches.length, 3);
  assert.deepEqual(
    batches.map((b) => b.length),
    [5, 5, 2]
  );

  // Empty & cap at 8
  assert.deepEqual(chunkQuestionsForSolving([], 5), []);
  const capped = chunkQuestionsForSolving(items, 20);
  assert.equal(capped[0].length, 8);
}

// ===============================================================
// Suite 2: normalizeSolvedShortAnswer
// ===============================================================
{
  assert.equal(normalizeSolvedShortAnswer("2,5 cm"), "2,5");
  assert.equal(normalizeSolvedShortAnswer("-1.5"), "-1,5");
  assert.equal(normalizeSolvedShortAnswer("146 triệu đồng"), "146");
  assert.equal(normalizeSolvedShortAnswer("$35$"), "35");
  assert.equal(normalizeSolvedShortAnswer(""), "");
}

// ===============================================================
// Suite 3: applyAiSolvedAnswersToQuestions (MC, TF, SA + LaTeX repair)
// ===============================================================
{
  const questions = [
    {
      question_type: "multiple_choice",
      text: "Cho $u_1 = 3, q = 2$. Tính $u_5$.",
      options: [
        { code: "A", text: "96", is_correct: false },
        { code: "B", text: "48", is_correct: false },
        { code: "C", text: "24", is_correct: false },
        { code: "D", text: "30", is_correct: false }
      ],
      explanation: null,
      answerDetected: false,
      answerSource: "missing"
    },
    {
      question_type: "true_false",
      text: "Cho hàm số $y = \\sin 2x$.",
      options: [
        { code: "a", text: "Chu kì $2\\pi$", is_correct: false },
        { code: "b", text: "Đồng biến trên $(0; \\pi/4)$", is_correct: false },
        { code: "c", text: "Hàm số lẻ", is_correct: false },
        { code: "d", text: "GTLN trên $[\\pi/2; \\pi]$ bằng 1", is_correct: false }
      ],
      explanation: null,
      answerDetected: false,
      answerSource: "missing"
    },
    {
      question_type: "short_answer",
      text: "Tính $\\lim \\frac{(n+1)(2n-3)}{n^2+4}$.",
      options: [],
      short_answer: null,
      explanation: null,
      answerDetected: false,
      answerSource: "missing"
    }
  ];

  const solvedEntries = [
    {
      index: 0,
      mc_answer: "B",
      explanation: "Ta có $u_5 = 3 \\cdot 2^4 = 48$."
    },
    {
      index: 1,
      tf_answers: { a: false, b: true, c: true, d: false },
      explanation: "Chu kì $T = \frac{2\\pi}{2} = \\pi$."
    },
    {
      index: 2,
      short_answer: "2,0 m",
      explanation: "Giới hạn bằng $2$."
    }
  ];

  const result = applyAiSolvedAnswersToQuestions(questions, solvedEntries);
  assert.equal(result.solvedCount, 3);
  assert.equal(result.skippedCount, 0);

  // MC
  assert.equal(result.questions[0].answerDetected, true);
  assert.equal(result.questions[0].answerSource, "ai_solved");
  assert.equal(result.questions[0].options.find((o) => o.is_correct)?.code, "B");
  assert.ok(result.questions[0].explanation.includes("48"));

  // TF + JSON-escaped \frac repaired in explanation
  assert.equal(result.questions[1].answerDetected, true);
  assert.equal(result.questions[1].answerSource, "ai_solved");
  assert.deepEqual(
    result.questions[1].options.map((o) => o.is_correct),
    [false, true, true, false]
  );
  assert.equal(result.questions[1].explanation, "Chu kì $T = \\frac{2\\pi}{2} = \\pi$.");

  // Short Answer
  assert.equal(result.questions[2].answerDetected, true);
  assert.equal(result.questions[2].answerSource, "ai_solved");
  assert.equal(result.questions[2].short_answer, "2,0");
}

// ===============================================================
// Suite 4: Never overwrites existing detected or manual answers
// ===============================================================
{
  const questions = [
    {
      question_type: "multiple_choice",
      text: "Câu đã có đáp án gốc",
      options: [
        { code: "A", text: "1", is_correct: true },
        { code: "B", text: "2", is_correct: false },
        { code: "C", text: "3", is_correct: false },
        { code: "D", text: "4", is_correct: false }
      ],
      explanation: "Lời giải gốc",
      answerDetected: true,
      answerSource: "answer_table"
    },
    {
      question_type: "short_answer",
      text: "Câu giáo viên đã sửa tay",
      options: [],
      short_answer: "12",
      explanation: null,
      answerDetected: true,
      answerSource: "manual"
    }
  ];

  const result = applyAiSolvedAnswersToQuestions(questions, [
    { index: 0, mc_answer: "D", explanation: "Lời giải AI" },
    { index: 1, short_answer: "99", explanation: "Lời giải AI" }
  ]);

  assert.equal(result.solvedCount, 0);
  assert.equal(result.skippedCount, 2);
  assert.equal(result.questions[0].options.find((o) => o.is_correct)?.code, "A");
  assert.equal(result.questions[0].answerSource, "answer_table");
  assert.equal(result.questions[0].explanation, "Lời giải gốc");
  assert.equal(result.questions[1].short_answer, "12");
  assert.equal(result.questions[1].answerSource, "manual");
}

console.log("aiSolverLogic.test.mjs: 4 test suites passed.");
