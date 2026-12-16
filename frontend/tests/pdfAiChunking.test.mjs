import assert from "node:assert/strict";
import {
  parsePageRangeSpec,
  chunkPageNumbers,
  formatPageRangeLabel,
  computeImportStats,
  stripLeadingQuestionPrefix,
  isPhantomAnswerKeyQuestion,
  filterPhantomQuestionsAndSalvageAnswers,
  normalizeMcAnswerCode,
  normalizeTfAnswerMap,
  normalizeShortAnswerValue,
  mergeSplitBatchQuestions,
  mergeAiAnswerKeyIntoQuestions,
  isTimeoutOrOverloadError,
  splitFailedBatch,
  formatCompactPageSpec,
  buildPartialStopInfo,
  stripVariationMarkdownTable
} from "../src/utils/pdfAiChunking.js";
import { repairJsonEscapedLatex } from "../api/_latexRepair.js";

function runTests() {
  // Suite 1: parsePageRangeSpec
  assert.deepEqual(parsePageRangeSpec("", 4), [1, 2, 3, 4]);
  assert.deepEqual(parsePageRangeSpec("   ", 3), [1, 2, 3]);
  assert.deepEqual(parsePageRangeSpec("tất cả", 3), [1, 2, 3]);
  assert.deepEqual(parsePageRangeSpec("1-4", 18), [1, 2, 3, 4]);
  assert.deepEqual(parsePageRangeSpec("4-1", 18), [1, 2, 3, 4]);
  assert.deepEqual(parsePageRangeSpec("1, 3, 5-7, 3", 10), [1, 3, 5, 6, 7]);
  assert.deepEqual(parsePageRangeSpec("16-25", 18), [16, 17, 18]); // clamps upper bound when partially in range

  assert.throws(() => parsePageRangeSpec("20-25", 18), /nằm ngoài số trang/);
  assert.throws(() => parsePageRangeSpec("0", 18), /không tồn tại/);
  assert.throws(() => parsePageRangeSpec("abc", 18), /không hợp lệ/);

  // Suite 2: chunkPageNumbers
  assert.deepEqual(chunkPageNumbers([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunkPageNumbers([1, 2, 3, 4], 2), [[1, 2], [3, 4]]);
  assert.deepEqual(chunkPageNumbers([5], 2), [[5]]);
  assert.deepEqual(chunkPageNumbers([1, 2, 3, 4, 5, 6], 10), [[1, 2, 3, 4], [5, 6]]); // capped at 4

  // Suite 3: formatPageRangeLabel
  assert.equal(formatPageRangeLabel([1]), "trang 1");
  assert.equal(formatPageRangeLabel([1, 2]), "trang 1–2");
  assert.equal(formatPageRangeLabel([1, 2, 3, 5, 8, 9]), "trang 1–3, 5, 8–9");

  // Suite 4: computeImportStats
  const stats = computeImportStats([
    { question_type: "multiple_choice", answerDetected: true, localPreviewUrl: "blob:1" },
    { question_type: "true_false", answerDetected: false },
    { question_type: "short_answer", answerDetected: true, imageUrl: "https://example.com/a.png" }
  ]);
  assert.deepEqual(stats, {
    total: 3,
    mc: 1,
    tf: 1,
    sa: 1,
    detectedAnswers: 2,
    missingAnswers: 1,
    extractedFigures: 2
  });

  // Suite 5: Answer normalization helpers (MC, TF, Short Answer)
  assert.equal(normalizeMcAnswerCode("C"), "C");
  assert.equal(normalizeMcAnswerCode("Chọn A."), "A");
  assert.equal(normalizeMcAnswerCode("Đáp án: d"), "D");
  assert.deepEqual(normalizeTfAnswerMap(["Đúng", "Sai", "Đúng", "Sai"]), {
    a: true,
    b: false,
    c: true,
    d: false
  });
  assert.deepEqual(normalizeTfAnswerMap("Đ - S - Đ - S"), {
    a: true,
    b: false,
    c: true,
    d: false
  });
  assert.deepEqual(normalizeTfAnswerMap("a) Sai, b) Đúng, c) Đúng, d) Sai"), {
    a: false,
    b: true,
    c: true,
    d: false
  });

  // Suite 6: Cross-page answer table merge (Sở Phú Thọ style: questions on pages 5-8, answer table on page 9)
  const makeMcQ = (num) => ({
    question_type: "multiple_choice",
    question_number: num,
    text: `Câu ${num}`,
    options: ["A", "B", "C", "D"].map((code) => ({ code, text: code, is_correct: false })),
    answerDetected: false,
    answerSource: "missing"
  });
  const makeTfQ = (num) => ({
    question_type: "true_false",
    question_number: num,
    text: `Câu ${num} Đ/S`,
    options: ["a", "b", "c", "d"].map((code) => ({ code, text: code, is_correct: false })),
    answerDetected: false,
    answerSource: "missing"
  });
  const makeSaQ = (num) => ({
    question_type: "short_answer",
    question_number: num,
    text: `Câu ${num} TLN`,
    options: [],
    short_answer: null,
    answerDetected: false,
    answerSource: "missing"
  });

  const phuThoQuestions = [makeMcQ(1), makeMcQ(2), makeTfQ(1), makeTfQ(2), makeSaQ(1), makeSaQ(2)];
  const phuThoAnswerKey = [
    { question_type: "multiple_choice", question_number: 1, mc_answer: "C" },
    { question_type: "multiple_choice", question_number: 2, mc_answer: "A" },
    { question_type: "true_false", question_number: 1, tf_answers: ["Đúng", "Sai", "Đúng", "Sai"] },
    { question_type: "true_false", question_number: 2, tf_answers: { a: true, b: true, c: false, d: true } },
    { question_type: "short_answer", question_number: 1, short_answer: "1,08" },
    { question_type: "short_answer", question_number: 2, short_answer: "119" }
  ];

  const mergedPhuTho = mergeAiAnswerKeyIntoQuestions(phuThoQuestions, phuThoAnswerKey);
  assert.equal(mergedPhuTho.every((q) => q.answerDetected), true);
  assert.equal(mergedPhuTho[0].options.find((o) => o.is_correct)?.code, "C");
  assert.equal(mergedPhuTho[1].options.find((o) => o.is_correct)?.code, "A");
  assert.deepEqual(
    mergedPhuTho[2].options.map((o) => o.is_correct),
    [true, false, true, false]
  );
  assert.deepEqual(
    mergedPhuTho[3].options.map((o) => o.is_correct),
    [true, true, false, true]
  );
  assert.equal(mergedPhuTho[4].short_answer, "1,08");
  assert.equal(mergedPhuTho[5].short_answer, "119");

  // Suite 7: Split solution across batches (Sở Hà Tĩnh style: TF Q2 split across page 6 & page 7)
  const haTinhQuestions = [makeMcQ(1), makeTfQ(2), makeSaQ(1)];
  const haTinhKeys = [
    {
      question_type: "multiple_choice",
      question_number: 1,
      mc_answer: "Chọn A.",
      explanation: "Từ bảng biến thiên, f'(x) > 0 trên (-1;2)."
    },
    // Batch 3 (page 6) only saw a), b) of TF Q2
    {
      question_type: "true_false",
      question_number: 2,
      tf_answers: { a: true, b: true },
      explanation: "a) Đúng. b) Đúng."
    },
    // Batch 4 (page 7) saw c), d) of TF Q2
    {
      question_type: "true_false",
      question_number: 2,
      tf_answers: { c: false, d: false },
      explanation: "c) Sai. d) Sai."
    },
    {
      question_type: "short_answer",
      question_number: 1,
      short_answer: "750",
      explanation: "L'(x) = 0 <=> x = 750."
    }
  ];
  const mergedHaTinh = mergeAiAnswerKeyIntoQuestions(haTinhQuestions, haTinhKeys);
  assert.equal(mergedHaTinh.every((q) => q.answerDetected), true);
  assert.equal(mergedHaTinh[0].answerSource, "solution");
  assert.ok(mergedHaTinh[0].explanation.includes("bảng biến thiên"));
  assert.deepEqual(
    mergedHaTinh[1].options.map((o) => o.is_correct),
    [true, true, false, false]
  );
  assert.ok(mergedHaTinh[1].explanation.includes("a) Đúng") && mergedHaTinh[1].explanation.includes("c) Sai"));
  assert.equal(mergedHaTinh[2].short_answer, "750");

  // Suite 8: stripLeadingQuestionPrefix
  assert.equal(
    stripLeadingQuestionPrefix("Câu 15. Bảng dưới đây thống kê tuổi thọ"),
    "Bảng dưới đây thống kê tuổi thọ"
  );
  assert.equal(
    stripLeadingQuestionPrefix("Câu 2: Một căn phòng dạng hình hộp chữ nhật"),
    "Một căn phòng dạng hình hộp chữ nhật"
  );
  assert.equal(
    stripLeadingQuestionPrefix("Question 3) Choose the correct answer"),
    "Choose the correct answer"
  );
  assert.equal(
    stripLeadingQuestionPrefix("Câu nói nào sau đây là đúng?"),
    "Câu nói nào sau đây là đúng?"
  );

  // Suite 9: isPhantomAnswerKeyQuestion & filterPhantomQuestionsAndSalvageAnswers
  const phantomSa = {
    question_type: "short_answer",
    question_number: 1,
    text: "Câu 1. Phần III – Trắc nghiệm trả lời ngắn (0,5 điểm/câu; tổng 1,0 điểm)",
    options: [],
    short_answer: "1,08",
    answerDetected: true
  };
  const realSa = {
    question_type: "short_answer",
    question_number: 1,
    text: "Một nhà máy A chuyên sản xuất một loại sản phẩm...",
    options: [],
    short_answer: null,
    answerDetected: false
  };
  assert.equal(isPhantomAnswerKeyQuestion(phantomSa), true);
  assert.equal(isPhantomAnswerKeyQuestion(realSa), false);

  const cleaned = filterPhantomQuestionsAndSalvageAnswers([realSa, phantomSa], []);
  assert.equal(cleaned.questions.length, 1);
  assert.equal(cleaned.answerKeys.length, 1);
  assert.equal(cleaned.answerKeys[0].short_answer, "1,08");

  const mergedSalvaged = mergeAiAnswerKeyIntoQuestions(cleaned.questions, cleaned.answerKeys);
  assert.equal(mergedSalvaged[0].answerDetected, true);
  assert.equal(mergedSalvaged[0].short_answer, "1,08");

  // Suite 10: normalizeShortAnswerValue with physical units & Roman numeral phantom headings
  assert.equal(normalizeShortAnswerValue("0,04 s"), "0,04");
  assert.equal(normalizeShortAnswerValue("0,8 m"), "0,8");
  assert.equal(normalizeShortAnswerValue("144 cm/s"), "144");
  assert.equal(normalizeShortAnswerValue("0,48 μm"), "0,48");
  assert.equal(normalizeShortAnswerValue("-2,5°C"), "-2,5");
  assert.equal(
    isPhantomAnswerKeyQuestion({
      question_type: "short_answer",
      text: "I. BẢNG ĐÁP ÁN NHANH",
      options: []
    }),
    true
  );
  assert.equal(
    isPhantomAnswerKeyQuestion({
      question_type: "multiple_choice",
      text: "II. GIẢI CHI TIẾT PHẦN I – 18 CÂU",
      options: []
    }),
    true
  );

  // Suite 11: Cross-page split True/False question (stem + figure at bottom of page 2, a/b/c/d at top of page 3)
  const splitTfBatches = [
    {
      question_type: "true_false",
      question_number: 1,
      text: "Cho hàm số $y = \\sin 2x$ có đồ thị như hình vẽ trên đoạn $[-\\pi; \\pi]$.",
      options: [],
      figure_box: { page: 2, ymin: 740, xmin: 260, ymax: 910, xmax: 730 },
      image_note: "Đồ thị hàm số y = sin 2x",
      answerDetected: false,
      answerSource: "missing"
    },
    {
      question_type: "true_false",
      question_number: 1,
      text: "",
      options: [
        { code: "a", text: "Hàm số đã cho tuần hoàn với chu kì $2\\pi$.", is_correct: false },
        { code: "b", text: "Hàm số đồng biến trên khoảng $(0; \\frac{\\pi}{4})$.", is_correct: false },
        { code: "c", text: "Hàm số đã cho là hàm số lẻ.", is_correct: false },
        { code: "d", text: "Giá trị lớn nhất của hàm số trên đoạn $[\\frac{\\pi}{2}; \\pi]$ bằng $1$.", is_correct: false }
      ],
      figure_box: null,
      answerDetected: false,
      answerSource: "missing"
    },
    {
      question_type: "true_false",
      question_number: 2,
      text: "Một người tập chạy bộ...",
      options: [
        { code: "a", text: "Ý a", is_correct: false },
        { code: "b", text: "Ý b", is_correct: false },
        { code: "c", text: "Ý c", is_correct: false },
        { code: "d", text: "Ý d", is_correct: false }
      ],
      answerDetected: false,
      answerSource: "missing"
    }
  ];

  const stitchedTf = mergeSplitBatchQuestions(splitTfBatches);
  assert.equal(stitchedTf.length, 2, "merges split TF question #1 across batches");
  assert.equal(stitchedTf[0].options.length, 4, "restores all 4 a/b/c/d statements");
  assert.equal(stitchedTf[0].figure_box?.page, 2, "preserves figure_box from page 2");
  assert.ok(stitchedTf[0].text.includes("\\sin 2x"), "preserves stem from page 2");

  // And merging answer key from page 5 now succeeds on the stitched question
  const stitchedWithKey = mergeAiAnswerKeyIntoQuestions(stitchedTf, [
    {
      question_type: "true_false",
      question_number: 1,
      tf_answers: { a: false, b: true, c: true, d: false }
    }
  ]);
  assert.equal(stitchedWithKey[0].answerDetected, true);
  assert.deepEqual(
    stitchedWithKey[0].options.map((o) => o.is_correct),
    [false, true, true, false]
  );

  // Suite 12: Partial options split across pages (a, b on page 2; c, d on page 3 with stub text "(tiếp theo)")
  const partialSplit = [
    {
      question_type: "true_false",
      question_number: 3,
      text: "Cho dãy số $(u_n)$...",
      options: [
        { code: "a", text: "Mệnh đề a", is_correct: false },
        { code: "b", text: "Mệnh đề b", is_correct: false }
      ],
      answerDetected: false
    },
    {
      question_type: "true_false",
      question_number: null,
      text: "(tiếp theo)",
      options: [
        { code: "c", text: "Mệnh đề c", is_correct: false },
        { code: "d", text: "Mệnh đề d", is_correct: false }
      ],
      answerDetected: false
    }
  ];
  const mergedPartial = mergeSplitBatchQuestions(partialSplit);
  assert.equal(mergedPartial.length, 1);
  assert.deepEqual(
    mergedPartial[0].options.map((o) => o.code),
    ["a", "b", "c", "d"]
  );
  assert.equal(mergedPartial[0].text, "Cho dãy số $(u_n)$...", "does not append stub text");

  // Suite 13: Timeout/504 detection & auto-split batch helper
  assert.equal(isTimeoutOrOverloadError({ status: 504, message: "Gateway Timeout" }), true);
  assert.equal(isTimeoutOrOverloadError({ status: 503, message: "Service Unavailable" }), true);
  assert.equal(isTimeoutOrOverloadError({ code: "AI_TIMEOUT", message: "quá thời gian" }), true);
  assert.equal(isTimeoutOrOverloadError({ status: 400, message: "Bad request" }), false);
  assert.equal(isTimeoutOrOverloadError({ status: 429, message: "Rate limited" }), false);

  assert.deepEqual(splitFailedBatch([4, 5]), [[4], [5]]);
  assert.deepEqual(splitFailedBatch([4, 5, 6, 7]), [[4, 5], [6, 7]]);
  assert.equal(splitFailedBatch([5]), null);
  assert.equal(splitFailedBatch([]), null);

  // Suite 14: repairJsonEscapedLatex restores \frac, \begin, \text, \tan, \right, \neq corrupted by JSON.parse
  assert.equal(
    repairJsonEscapedLatex("Cho dãy số $(u_n)$ với $u_n = \frac{3n-1}{n+1}$."),
    "Cho dãy số $(u_n)$ với $u_n = \\frac{3n-1}{n+1}$."
  );
  assert.equal(
    repairJsonEscapedLatex("$y = \frac{g(x)}{f(x)}$ và $\begin{cases} x=1 \\\\ y=2 \\end{cases}$"),
    "$y = \\frac{g(x)}{f(x)}$ và $\\begin{cases} x=1 \\\\ y=2 \\end{cases}$"
  );
  assert.equal(
    repairJsonEscapedLatex("Hàm số $y = \tan x$ với $x \neq 0$ và $\text{Fe}_2\text{O}_3$"),
    "Hàm số $y = \\tan x$ với $x \\neq 0$ và $\\text{Fe}_2\\text{O}_3$"
  );
  assert.equal(
    repairJsonEscapedLatex("Dòng 1\nDòng 2 không bị hỏng"),
    "Dòng 1\nDòng 2 không bị hỏng"
  );

  // Suite 15: Partial stop metadata & compact resume page spec
  assert.equal(formatCompactPageSpec([1, 2, 3, 5, 7, 8, 9]), "1-3, 5, 7-9");
  assert.equal(formatCompactPageSpec([15, 16, 17]), "15-17");
  assert.equal(formatCompactPageSpec([]), "");

  const rateLimitPartial = buildPartialStopInfo({
    completedPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    failedBatchPages: [15, 16],
    remainingQueue: [[17, 18], [19, 20]],
    totalTargetPages: 20,
    extractedCount: 33,
    reason: "API Gemini đã chạm giới hạn lượt đọc miễn phí trong ngày (Free Tier).",
    status: 429,
    aborted: false
  });
  assert.equal(rateLimitPartial.isRateLimit, true);
  assert.equal(rateLimitPartial.aborted, false);
  assert.equal(rateLimitPartial.completedRange, "1-14");
  assert.equal(rateLimitPartial.resumeFromPage, 15);
  assert.equal(rateLimitPartial.resumeRange, "15-20");
  assert.equal(rateLimitPartial.lastCompletedPage, 14);
  assert.equal(rateLimitPartial.extractedCount, 33);
  assert.ok(rateLimitPartial.message.includes("15-20"));
  assert.ok(rateLimitPartial.message.includes("33 câu"));

  const userAbortedPartial = buildPartialStopInfo({
    completedPages: [1, 2, 3, 4],
    failedBatchPages: [5, 6],
    remainingQueue: [[7, 8]],
    totalTargetPages: 8,
    extractedCount: 12,
    aborted: true
  });
  assert.equal(userAbortedPartial.aborted, true);
  assert.equal(userAbortedPartial.isRateLimit, false);
  assert.equal(userAbortedPartial.resumeRange, "5-8");
  assert.ok(userAbortedPartial.message.includes("chủ động dừng"));

  // Suite 16: Loại bỏ bảng biến thiên Markdown bị AI sinh thừa khi đã cắt ảnh bảng biến thiên gốc,
  // nhưng vẫn giữ nguyên bảng số liệu thống kê hợp lệ
  const bbtMarkdown = [
    "Cho hàm số $y = f(x)$ có bảng biến thiên như sau:",
    "| $x$ | $-\\infty$ | $1$ | $3$ | $+\\infty$ |",
    "| --- | --- | --- | --- | --- |",
    "| $y'$ | | $-$ | $0$ | $+$ |",
    "| $y$ | $+\\infty$ | $\\searrow$ | $-9$ | $\\nearrow$ |",
    "",
    "Hàm số đã cho nghịch biến trên khoảng nào dưới đây?"
  ].join("\n");
  const strippedBbt = stripVariationMarkdownTable(bbtMarkdown, {
    hasFigure: true,
    imageNote: "Bảng biến thiên"
  });
  assert.equal(
    strippedBbt,
    "Cho hàm số $y = f(x)$ có bảng biến thiên như sau:\n\nHàm số đã cho nghịch biến trên khoảng nào dưới đây?"
  );

  const statsTable = [
    "Cho bảng tần số ghép nhóm sau:",
    "| Nhóm | $[40;50)$ | $[50;60)$ | $[60;70)$ |",
    "| --- | --- | --- | --- |",
    "| Tần số | $5$ | $8$ | $7$ |",
    "Tính số trung bình cộng."
  ].join("\n");
  assert.equal(
    stripVariationMarkdownTable(statsTable, { hasFigure: false }),
    statsTable
  );

  console.log("pdfAiChunking.test.mjs: 16 test suites passed.");
}

runTests();
