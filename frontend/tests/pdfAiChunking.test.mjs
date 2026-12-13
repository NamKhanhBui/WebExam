import assert from "node:assert/strict";
import {
  parsePageRangeSpec,
  chunkPageNumbers,
  formatPageRangeLabel,
  computeImportStats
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

  console.log("pdfAiChunking.test.mjs: 4 test suites passed.");
}

runTests();
