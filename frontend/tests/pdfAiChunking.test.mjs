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
  mergeAiAnswerKeyIntoQuestions
} from "../src/utils/pdfAiChunking.js";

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

  console.log("pdfAiChunking.test.mjs: 10 test suites passed.");
}

runTests();
