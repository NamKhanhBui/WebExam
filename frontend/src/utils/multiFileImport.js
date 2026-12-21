// Tiện ích nhập đồng thời nhiều tệp đề thi (Word / PDF / Ảnh)
// Dùng chung cho cả chế độ Tạo đề thi (TeacherPanel) và Ngân hàng câu hỏi (BackgroundImportContext)

export const LOCAL_EXAM_EXT_RE = /\.docx$|\.pdf$/i;
export const AI_EXAM_EXT_RE = /\.pdf$|\.(png|jpe?g|webp)$/i;
export const IMAGE_EXAM_EXT_RE = /\.(png|jpe?g|webp)$/i;
export const DOCX_EXAM_EXT_RE = /\.docx$/i;
export const PDF_EXAM_EXT_RE = /\.pdf$/i;

export function isSupportedDocxFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return (
    DOCX_EXAM_EXT_RE.test(name) ||
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

export function isSupportedPdfFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return PDF_EXAM_EXT_RE.test(name) || type === "application/pdf";
}

export function isSupportedImageFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return type.startsWith("image/") || IMAGE_EXAM_EXT_RE.test(name);
}

function fileIdentityKey(file) {
  return `${String(file?.name || "").toLowerCase()}::${Number(file?.size) || 0}::${Number(file?.lastModified) || 0}`;
}

/**
 * Lọc, loại trùng và phân luồng danh sách tệp cho chế độ đọc cục bộ (local) hoặc AI.
 * Khi preferredMode === "auto" (kéo thả), nếu tất cả tệp là ảnh thì tự chuyển sang "ai".
 */
export function classifyDroppedFiles(fileList, preferredMode = "auto") {
  const raw = Array.from(fileList || []).filter(Boolean);
  const seen = new Set();
  const unique = [];
  for (const f of raw) {
    const key = fileIdentityKey(f);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }

  let mode = preferredMode;
  if (mode === "auto") {
    const allImages = unique.length > 0 && unique.every((f) => isSupportedImageFile(f));
    mode = allImages ? "ai" : "local";
  }

  const accepted = [];
  const rejected = [];
  for (const f of unique) {
    const ok =
      mode === "ai"
        ? isSupportedPdfFile(f) || isSupportedImageFile(f)
        : isSupportedDocxFile(f) || isSupportedPdfFile(f);
    if (ok) accepted.push(f);
    else rejected.push(f);
  }

  return { mode, accepted, rejected };
}

/**
 * Định dạng nhãn danh sách tệp gọn gàng cho tiêu đề và thông báo.
 */
export function formatBatchFileName(filesOrNames) {
  const names = Array.from(filesOrNames || [])
    .map((item) => (typeof item === "string" ? item : item?.fileName || item?.name || ""))
    .filter(Boolean);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]} + ${names.length - 1} tệp khác`;
}

export function buildBatchStats(questions = []) {
  const list = Array.isArray(questions) ? questions : [];
  return {
    total: list.length,
    mc: list.filter((q) => (q.question_type || "multiple_choice") === "multiple_choice").length,
    tf: list.filter((q) => q.question_type === "true_false").length,
    sa: list.filter((q) => q.question_type === "short_answer").length,
    missingAnswers: list.filter((q) => !q.answerDetected).length,
    extractedFigures: list.filter((q) =>
      Boolean(q.localImageBlob || q.localPreviewUrl || q.image_url || q.imageUrl || q.svg_code || q.svgCode)
    ).length
  };
}

/**
 * Đọc tuần tự 1 hoặc nhiều tệp đề thi, gắn `sourceFile` & `sourceFileName` cho từng câu hỏi,
 * cô lập lỗi theo từng tệp (tệp lỗi/sai môn/PDF scan sẽ bị bỏ qua mà không chặn các tệp còn lại).
 */
export async function runBatchExamImport({
  files,
  useAi = false,
  aiOptions = {},
  parseFile,
  parseFileWithAI,
  validateFile,
  onProgress,
  revokeQuestions,
  signal,
  getCancelMode
}) {
  const fileList = Array.from(files || []).filter(Boolean);
  const totalFiles = fileList.length;
  const isBatch = totalFiles > 1;

  if (totalFiles === 0) {
    return {
      questions: [],
      fileName: "",
      sourceFile: null,
      succeeded: [],
      failed: [],
      stats: buildBatchStats([]),
      hasComplexMathPdf: false,
      partial: null,
      suggestedSubject: "",
      detectedSubject: "",
      scannedPdfFile: null,
      aborted: false,
      discarded: false
    };
  }

  const allQuestions = [];
  const succeeded = [];
  const failed = [];
  let hasComplexMathPdf = false;
  let lastPartial = null;
  let suggestedSubject = "";
  let detectedSubject = "";
  let scannedPdfFile = null;

  const reportProgress = (fileIndex, fileName, info) => {
    if (!onProgress) return;
    const filePct = Math.max(0, Math.min(100, Number(info?.percent) || 10));
    const overallPct = Math.round(((fileIndex + filePct / 100) / totalFiles) * 100);
    const prefix = isBatch ? `Tệp ${fileIndex + 1}/${totalFiles} (${fileName}): ` : "";
    onProgress({
      ...info,
      stage: info?.stage || (useAi ? "ai" : "local"),
      percent: Math.max(5, Math.min(100, overallPct)),
      extractedSoFar: allQuestions.length + (Number(info?.extractedSoFar) || 0),
      fileIndex,
      totalFiles,
      fileName,
      message: `${prefix}${info?.message || (useAi ? "AI đang phân tích đề…" : "Đang đọc tệp…")}`
    });
  };

  const cleanupAll = () => {
    if (revokeQuestions && allQuestions.length > 0) {
      revokeQuestions(allQuestions);
    }
  };

  for (let i = 0; i < totalFiles; i++) {
    const file = fileList[i];
    if (signal?.aborted) {
      if (getCancelMode?.() === "discard") {
        cleanupAll();
        return {
          questions: [],
          fileName: formatBatchFileName(fileList),
          sourceFile: null,
          succeeded: [],
          failed,
          stats: buildBatchStats([]),
          hasComplexMathPdf: false,
          partial: null,
          suggestedSubject: "",
          detectedSubject: "",
          scannedPdfFile: null,
          aborted: true,
          discarded: true
        };
      }
      lastPartial = {
        aborted: true,
        message: `Đã dừng quét ở tệp ${i + 1}/${totalFiles}. Đã giữ lại ${allQuestions.length} câu hỏi từ ${succeeded.length} tệp đã đọc.`
      };
      break;
    }

    reportProgress(i, file.name, {
      stage: useAi ? "init" : "local",
      percent: useAi ? 5 : 30,
      extractedSoFar: 0,
      message: useAi ? "Đang khởi tạo trình đọc đề AI…" : "Đang đọc tệp Word / PDF trực tiếp…"
    });

    try {
      const result = useAi
        ? await parseFileWithAI(file, {
            ...(isBatch ? {} : aiOptions),
            signal,
            onProgress: (info) => reportProgress(i, file.name, info)
          })
        : await parseFile(file);

      if (useAi && getCancelMode?.() === "discard") {
        if (revokeQuestions) revokeQuestions(result?.questions || []);
        cleanupAll();
        return {
          questions: [],
          fileName: formatBatchFileName(fileList),
          sourceFile: null,
          succeeded: [],
          failed,
          stats: buildBatchStats([]),
          hasComplexMathPdf: false,
          partial: null,
          suggestedSubject: "",
          detectedSubject: "",
          scannedPdfFile: null,
          aborted: true,
          discarded: true
        };
      }

      const rawQs = Array.isArray(result?.questions) ? result.questions : [];
      if (rawQs.length === 0) {
        failed.push({
          fileName: file.name,
          code: "EMPTY",
          reason:
            "Không tìm thấy câu hỏi đúng cấu trúc trong tệp này. Kiểm tra lại định dạng câu hỏi hoặc thử 'Đọc PDF / Ảnh bằng AI'."
        });
        continue;
      }

      if (validateFile) {
        const check = validateFile(file, rawQs);
        if (check && !check.allowed) {
          if (revokeQuestions) revokeQuestions(rawQs);
          failed.push({
            fileName: file.name,
            code: "SUBJECT_REJECTED",
            reason: check.reason || "Tệp không khớp bộ môn phụ trách."
          });
          continue;
        }
        if (check?.detection?.detectedSubject && !detectedSubject) {
          detectedSubject = check.detection.detectedSubject;
        }
        if (check?.suggestedSubject && !suggestedSubject) {
          suggestedSubject = check.suggestedSubject;
        }
      }

      const tagged = rawQs.map((q) => ({
        ...q,
        sourceFile: q.sourceFile || file,
        sourceFileName: q.sourceFileName || file.name
      }));
      allQuestions.push(...tagged);
      succeeded.push({ fileName: file.name, file, count: tagged.length });

      if (!isBatch && !useAi && result?.pdfMeta?.hasComplexMathType) {
        hasComplexMathPdf = true;
      }
      if (result?.partial) {
        lastPartial = isBatch
          ? {
              ...result.partial,
              message: `${file.name}: ${result.partial.message}`
            }
          : result.partial;
        if (result.partial.aborted) {
          break;
        }
      }
    } catch (err) {
      if (err?.name === "AbortError" || err?.code === "IMPORT_ABORTED") {
        if (getCancelMode?.() === "discard" || allQuestions.length === 0) {
          cleanupAll();
          return {
            questions: [],
            fileName: formatBatchFileName(fileList),
            sourceFile: null,
            succeeded: [],
            failed,
            stats: buildBatchStats([]),
            hasComplexMathPdf: false,
            partial: null,
            suggestedSubject: "",
            detectedSubject: "",
            scannedPdfFile: null,
            aborted: true,
            discarded: true
          };
        }
        lastPartial = {
          aborted: true,
          message: `Đã dừng quét ở tệp "${file.name}". Giữ lại ${allQuestions.length} câu hỏi từ ${succeeded.length} tệp trước đó.`
        };
        break;
      }

      if (!useAi && err?.code === "PDF_SCANNED_IMAGE" && !isBatch) {
        scannedPdfFile = file;
      }
      failed.push({
        fileName: file.name,
        code: err?.code || "ERROR",
        reason: err?.message || "Không thể đọc tệp đề thi."
      });
    }
  }

  return {
    questions: allQuestions,
    fileName: formatBatchFileName(succeeded.length > 0 ? succeeded : fileList),
    sourceFile: succeeded.length === 1 ? succeeded[0].file : !isBatch ? fileList[0] : null,
    succeeded,
    failed,
    stats: buildBatchStats(allQuestions),
    hasComplexMathPdf,
    partial: lastPartial,
    suggestedSubject,
    detectedSubject,
    scannedPdfFile,
    aborted: Boolean(lastPartial?.aborted),
    discarded: false
  };
}
