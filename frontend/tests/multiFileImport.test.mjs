import assert from "node:assert/strict";
import {
  classifyDroppedFiles,
  formatBatchFileName,
  runBatchExamImport
} from "../src/utils/multiFileImport.js";

async function runTests() {
  // Suite 1: classifyDroppedFiles & deduplication
  const fDocx = { name: "de_1.docx", size: 100, lastModified: 1, type: "" };
  const fDocxDup = { name: "de_1.docx", size: 100, lastModified: 1, type: "" };
  const fPdf = { name: "de_2.pdf", size: 200, lastModified: 2, type: "application/pdf" };
  const fPng = { name: "trang_1.png", size: 300, lastModified: 3, type: "image/png" };
  const fTxt = { name: "notes.txt", size: 50, lastModified: 4, type: "text/plain" };

  const localRes = classifyDroppedFiles([fDocx, fDocxDup, fPdf, fPng, fTxt], "local");
  assert.equal(localRes.mode, "local");
  assert.deepEqual(
    localRes.accepted.map((f) => f.name),
    ["de_1.docx", "de_2.pdf"]
  );
  assert.deepEqual(
    localRes.rejected.map((f) => f.name),
    ["trang_1.png", "notes.txt"]
  );

  const autoImgRes = classifyDroppedFiles([fPng], "auto");
  assert.equal(autoImgRes.mode, "ai");
  assert.deepEqual(autoImgRes.accepted.map((f) => f.name), ["trang_1.png"]);

  const aiMixedRes = classifyDroppedFiles([fPdf, fPng, fDocx], "ai");
  assert.deepEqual(
    aiMixedRes.accepted.map((f) => f.name),
    ["de_2.pdf", "trang_1.png"]
  );
  assert.deepEqual(aiMixedRes.rejected.map((f) => f.name), ["de_1.docx"]);

  // Suite 2: formatBatchFileName
  assert.equal(formatBatchFileName([]), "");
  assert.equal(formatBatchFileName([fDocx]), "de_1.docx");
  assert.equal(formatBatchFileName([fDocx, fPdf]), "de_1.docx, de_2.pdf");
  assert.equal(formatBatchFileName([fDocx, fPdf, fPng]), "de_1.docx + 2 tệp khác");

  // Suite 3: runBatchExamImport merges questions sequentially, tags sourceFile, isolates errors
  const fGood1 = { name: "toan_1.docx", size: 1, lastModified: 1 };
  const fScanned = { name: "scan.pdf", size: 2, lastModified: 2 };
  const fWrongSub = { name: "hoa_1.docx", size: 3, lastModified: 3 };
  const fGood2 = { name: "toan_2.docx", size: 4, lastModified: 4 };

  const revoked = [];
  const res = await runBatchExamImport({
    files: [fGood1, fScanned, fWrongSub, fGood2],
    useAi: false,
    parseFile: async (file) => {
      if (file.name === "scan.pdf") {
        const err = new Error("PDF scan");
        err.code = "PDF_SCANNED_IMAGE";
        throw err;
      }
      if (file.name === "toan_1.docx") {
        return {
          questions: [{ text: "Câu 1", question_type: "multiple_choice", answerDetected: true }],
          pdfMeta: { hasComplexMathType: true }
        };
      }
      if (file.name === "hoa_1.docx") {
        return {
          questions: [{ text: "Hóa", question_type: "multiple_choice", answerDetected: true, localPreviewUrl: "blob:hoa" }]
        };
      }
      return {
        questions: [{ text: "Câu 2", question_type: "short_answer", answerDetected: false }]
      };
    },
    validateFile: (file) => {
      if (file.name === "hoa_1.docx") {
        return { allowed: false, reason: "Sai bộ môn Hóa" };
      }
      return { allowed: true, suggestedSubject: "Toán", detection: { detectedSubject: "Toán" } };
    },
    revokeQuestions: (qs) => revoked.push(...qs)
  });

  assert.equal(res.questions.length, 2);
  assert.equal(res.questions[0].sourceFile, fGood1);
  assert.equal(res.questions[0].sourceFileName, "toan_1.docx");
  assert.equal(res.questions[1].sourceFile, fGood2);
  assert.equal(res.questions[1].sourceFileName, "toan_2.docx");
  assert.equal(res.succeeded.length, 2);
  assert.equal(res.failed.length, 2);
  assert.equal(res.failed[0].code, "PDF_SCANNED_IMAGE");
  assert.equal(res.failed[1].code, "SUBJECT_REJECTED");
  assert.equal(revoked.length, 1);
  assert.equal(res.scannedPdfFile, null); // multi-file batch does not trigger single-file scannedPdf banner
  assert.equal(res.hasComplexMathPdf, false);
  assert.equal(res.fileName, "toan_1.docx, toan_2.docx");
  assert.equal(res.stats.total, 2);
  assert.equal(res.stats.mc, 1);
  assert.equal(res.stats.sa, 1);
  assert.equal(res.stats.missingAnswers, 1);

  // Suite 4: Single-file keeps scannedPdfFile and hasComplexMathPdf
  const singleScan = await runBatchExamImport({
    files: [fScanned],
    useAi: false,
    parseFile: async () => {
      const err = new Error("PDF scan");
      err.code = "PDF_SCANNED_IMAGE";
      throw err;
    }
  });
  assert.equal(singleScan.scannedPdfFile, fScanned);

  // Suite 5: AI abort with keep preserves previous files; discard clears everything
  let cancelMode = "keep";
  const controller = new AbortController();
  const kept = await runBatchExamImport({
    files: [fGood1, fGood2],
    useAi: true,
    signal: controller.signal,
    getCancelMode: () => cancelMode,
    parseFileWithAI: async (file) => {
      if (file === fGood1) {
        controller.abort();
        return {
          questions: [{ text: "Câu AI 1", question_type: "multiple_choice", answerDetected: true }]
        };
      }
      return {
        questions: [{ text: "Câu AI 2", question_type: "multiple_choice", answerDetected: true }]
      };
    }
  });
  assert.equal(kept.aborted, true);
  assert.equal(kept.discarded, false);
  assert.equal(kept.questions.length, 1);
  assert.ok(kept.partial);

  cancelMode = "discard";
  const controller2 = new AbortController();
  const revoked2 = [];
  const discarded = await runBatchExamImport({
    files: [fGood1, fGood2],
    useAi: true,
    signal: controller2.signal,
    getCancelMode: () => cancelMode,
    revokeQuestions: (qs) => revoked2.push(...qs),
    parseFileWithAI: async () => {
      controller2.abort();
      return {
        questions: [{ text: "Câu AI 1", question_type: "multiple_choice", answerDetected: true }]
      };
    }
  });
  assert.equal(discarded.discarded, true);
  assert.equal(discarded.questions.length, 0);
  assert.equal(revoked2.length, 1);

  console.log("multiFileImport.test.mjs: 5 test suites passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
