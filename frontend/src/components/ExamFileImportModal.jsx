import React, { useState, useEffect, useRef } from "react";
import { MathText } from "./MathText";
import { RichTextToolbar } from "./RichTextToolbar";
import { hasRichFormatting } from "../utils/inlineFormat";
import { QuestionMedia } from "./QuestionMedia";
import { useFeedback } from "./Feedback";
import { FigureRegionCropModal } from "./FigureRegionCropModal";
import {
  canCropFromSourceFile,
  getPdfPageCount,
  isDocxSourceFile,
  isPdfSourceFile,
  revokePreviewUrl,
  revokeQuestionsPreviewUrls
} from "../utils/examFigureCropper";
import { parsePageRangeSpec } from "../utils/pdfAiChunking";
import { classifyDroppedFiles } from "../utils/multiFileImport";
import { solveQuestionsWithAI } from "../utils/examFileExtractor";
import {
  TrashIcon,
  UploadIcon,
  CheckCircleIcon,
  XIcon,
  SaveIcon,
  AlertTriangleIcon
} from "./Icons";
import {
  GRADE_LEVELS,
  getGradeLabel,
  SEMESTERS,
  getSemesterLabel,
  getQuestionTypeMeta,
  sanitizeShortAnswer,
  isValidShortAnswerFormat
} from "../constants/thpt2018";

const SOURCE_LABELS = {
  asterisk: "Nhận diện: Dấu *",
  highlight: "Nhận diện: Highlight / tô nền",
  style: "Nhận diện: Gạch chân / màu / in đậm",
  inline: "Nhận diện: Dòng Đáp án",
  answer_table: "Nhận diện: Bảng đáp án riêng",
  solution: "Nhận diện: Lời giải chi tiết",
  ai: "Nhận diện: AI",
  ai_solved: "Đáp án do AI giải (cần rà soát)",
  manual: "Đã chỉnh tay",
  missing: "Chưa rõ đáp án"
};

function extractClipboardImage(event) {
  const items = event?.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "file" && it.type && it.type.startsWith("image/")) {
      return it.getAsFile();
    }
  }
  return null;
}

function isImageFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name);
}

export function ExamUploadDropzone({
  onFileSelected,
  onFilesSelected = null,
  onAiFileSelected,
  onAiFilesSelected = null,
  onCancelAi = null,
  backgroundSupported = false,
  loadingMode = null,
  loading = false,
  aiProgress = null,
  scannedPdfFile = null,
  onSwitchToAi,
  label,
  hint
}) {
  const [dragging, setDragging] = useState(false);
  const [pendingPdf, setPendingPdf] = useState(null); // { file, totalPages }
  const [pageRangeInput, setPageRangeInput] = useState("");
  const [pageRangeError, setPageRangeError] = useState("");
  const [dropNotice, setDropNotice] = useState("");
  const [inspectingPdf, setInspectingPdf] = useState(false);

  const activeMode = loadingMode || (loading ? "local" : null);
  const isBusy = Boolean(activeMode) || inspectingPdf;
  const isLocalBusy = activeMode === "local";
  const isAiBusy = activeMode === "ai";

  const inspectAndStagePdf = async (file) => {
    setInspectingPdf(true);
    setPageRangeError("");
    try {
      const totalPages = await getPdfPageCount(file);
      if (totalPages > 0) {
        setPendingPdf({ file, totalPages });
        setPageRangeInput(totalPages > 12 ? "1-4" : "");
      } else {
        setPendingPdf(null);
        if (onAiFileSelected) onAiFileSelected(file, { pageRange: "" });
        else onFileSelected(file);
      }
    } catch {
      setPendingPdf(null);
      if (onAiFileSelected) onAiFileSelected(file, { pageRange: "" });
      else onFileSelected(file);
    } finally {
      setInspectingPdf(false);
    }
  };

  const handleChosenFile = (file, forceAi = false) => {
    if (!file || isBusy) return;
    if (isImageFile(file)) {
      setPendingPdf(null);
      if (onAiFileSelected) onAiFileSelected(file);
      else onFileSelected(file);
      return;
    }
    if (isPdfSourceFile(file) && onAiFileSelected) {
      inspectAndStagePdf(file);
      return;
    }
    setPendingPdf(null);
    if (forceAi && onAiFileSelected) onAiFileSelected(file);
    else onFileSelected(file);
  };

  const handleConfirmPdfAi = () => {
    if (!pendingPdf || !onAiFileSelected || isBusy) return;
    try {
      parsePageRangeSpec(pageRangeInput, pendingPdf.totalPages);
      setPageRangeError("");
      onAiFileSelected(pendingPdf.file, { pageRange: pageRangeInput.trim() });
    } catch (err) {
      setPageRangeError(err?.message || "Phạm vi trang không hợp lệ.");
    }
  };

  const handleChosenFiles = (fileList, preferredMode = "auto") => {
    if (isBusy) return;
    const { mode, accepted, rejected } = classifyDroppedFiles(fileList, preferredMode);
    if (rejected.length > 0) {
      const skippedNames = rejected.map((f) => f.name).join(", ");
      setDropNotice(
        mode === "ai"
          ? `Đã bỏ qua tệp không hỗ trợ chế độ AI: ${skippedNames}.`
          : `Đã bỏ qua tệp không hỗ trợ đọc trực tiếp (dùng nút Đọc PDF / Ảnh bằng AI cho ảnh): ${skippedNames}.`
      );
    } else {
      setDropNotice("");
    }
    if (accepted.length === 0) return;

    if (accepted.length === 1) {
      const single = accepted[0];
      if (mode === "ai") {
        setPendingPdf(null);
        if (isPdfSourceFile(single) && onAiFileSelected) {
          inspectAndStagePdf(single);
        } else if (onAiFileSelected) {
          onAiFileSelected(single);
        } else if (onFileSelected) {
          onFileSelected(single);
        }
        return;
      }
      handleChosenFile(single, false);
      return;
    }

    setPendingPdf(null);
    if (mode === "ai") {
      if (onAiFilesSelected) onAiFilesSelected(accepted);
      else if (onAiFileSelected) onAiFileSelected(accepted[0]);
      else if (onFilesSelected) onFilesSelected(accepted);
      else if (onFileSelected) onFileSelected(accepted[0]);
      return;
    }
    if (onFilesSelected) onFilesSelected(accepted);
    else if (onFileSelected) onFileSelected(accepted[0]);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (isBusy) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;
    handleChosenFiles(files, "auto");
  };

  return (
    <div
      className={`upload-zone ${dragging ? "is-dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isBusy) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <UploadIcon size={22} />
      <strong>{label || "Kéo thả hoặc chọn tệp đề thi Word / PDF"}</strong>
      <p className="page-sub">
        {hint ||
          "Tự động tách 3 phần chuẩn GDPT 2018 và nhận diện đáp án từ dấu *, tô nền, gạch chân, màu chữ, dòng Đáp án hoặc bảng đáp án cuối đề."}
      </p>

      <div className="row-wrap">
        <label
          className="btn btn-secondary btn-sm"
          aria-disabled={isBusy ? "true" : undefined}
          aria-busy={isLocalBusy ? "true" : undefined}
        >
          <span>
            {isLocalBusy
              ? "Đang đọc tệp…"
              : inspectingPdf
                ? "Đang kiểm tra PDF…"
                : "Chọn tệp Word / PDF"}
          </span>
          <input
            type="file"
            multiple
            accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={isBusy}
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (files.length > 0) handleChosenFiles(files, "local");
            }}
            className="sr-only"
          />
        </label>
        {onAiFileSelected || onAiFilesSelected ? (
          <label
            className="btn btn-primary btn-sm"
            aria-disabled={isBusy ? "true" : undefined}
            aria-busy={isAiBusy ? "true" : undefined}
          >
            <span>{isAiBusy ? "AI đang phân tích đề…" : "Đọc PDF / Ảnh bằng AI"}</span>
            <input
              type="file"
              multiple
              accept=".pdf,image/png,image/jpeg,image/webp,application/pdf"
              disabled={isBusy}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                if (files.length > 0) handleChosenFiles(files, "ai");
              }}
              className="sr-only"
            />
          </label>
        ) : null}
      </div>

      {dropNotice ? (
        <div className="field-error" role="status">
          {dropNotice}
        </div>
      ) : null}

      {pendingPdf && !isAiBusy ? (
        <div className="upload-pdf-config" role="region" aria-label="Tùy chọn nhập tệp PDF">
          <div className="upload-pdf-config-head">
            <div>
              <strong>{pendingPdf.file.name}</strong>
              <span className="upload-pdf-pages-badge">{pendingPdf.totalPages} trang</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={isBusy}
              onClick={() => {
                setPendingPdf(null);
                setPageRangeError("");
              }}
            >
              <XIcon size={14} /> Hủy
            </button>
          </div>

          <p className="page-sub" style={{ margin: 0, textAlign: "left" }}>
            Với đề Toán/Lí/Hóa có công thức MathType, bảng biến thiên, đồ thị hoặc bảng số liệu,
            nên đọc bằng AI theo từng cụm 2 trang để giữ nguyên công thức và tự cắt hình vẽ.
          </p>

          <div className="upload-pdf-range-row">
            <label htmlFor="pdf-page-range-input" className="upload-pdf-range-label">
              Phạm vi trang cần đọc:
            </label>
            <input
              id="pdf-page-range-input"
              type="text"
              className="input"
              value={pageRangeInput}
              disabled={isBusy}
              onChange={(e) => {
                setPageRangeInput(e.target.value);
                if (pageRangeError) setPageRangeError("");
              }}
              placeholder={`VD: 1-4 (để trống = tất cả ${pendingPdf.totalPages} trang)`}
            />
            {pendingPdf.totalPages > 4 ? (
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isBusy}
                  onClick={() => {
                    setPageRangeInput("1-4");
                    setPageRangeError("");
                  }}
                >
                  Trang 1–4
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isBusy}
                  onClick={() => {
                    setPageRangeInput("");
                    setPageRangeError("");
                  }}
                >
                  Tất cả ({pendingPdf.totalPages} trang)
                </button>
              </div>
            ) : null}
          </div>

          {pageRangeError ? (
            <div className="field-error" role="alert">
              {pageRangeError}
            </div>
          ) : null}

          <div className="row-wrap" style={{ justifyContent: "flex-start" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isBusy}
              onClick={handleConfirmPdfAi}
            >
              Đọc PDF bằng AI (công thức, hình vẽ, bảng biểu)
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={isBusy}
              onClick={() => {
                const f = pendingPdf.file;
                setPendingPdf(null);
                onFileSelected(f);
              }}
            >
              Đọc nhanh cục bộ (chỉ chữ thuần)
            </button>
          </div>
        </div>
      ) : null}

      {(isAiBusy || isLocalBusy) && aiProgress ? (
        <div className="upload-ai-progress" role="status" aria-live="polite">
          <div className="upload-ai-progress-head">
            <span>{aiProgress.message || (isAiBusy ? "AI đang phân tích đề thi…" : "Đang đọc tệp đề thi…")}</span>
            {Number.isFinite(aiProgress.percent) ? (
              <strong>{Math.max(0, Math.min(100, aiProgress.percent))}%</strong>
            ) : null}
          </div>
          <div
            className="upload-ai-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.max(0, Math.min(100, Number(aiProgress.percent) || 0))}
          >
            <div
              className="upload-ai-progress-fill"
              style={{ width: `${Math.max(6, Math.min(100, Number(aiProgress.percent) || 10))}%` }}
            />
          </div>
          {isAiBusy && (backgroundSupported || onCancelAi) ? (
            <div className="upload-ai-progress-foot">
              {backgroundSupported ? (
                <span className="upload-ai-progress-hint">
                  Có thể chuyển sang trang khác (VD: Ra đề) — AI vẫn tiếp tục quét ngầm.
                </span>
              ) : (
                <span />
              )}
              {onCancelAi ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    onCancelAi({ keepPartial: Number(aiProgress.extractedSoFar) > 0 })
                  }
                >
                  {Number(aiProgress.extractedSoFar) > 0
                    ? `Dừng & giữ ${aiProgress.extractedSoFar} câu`
                    : "Hủy quét"}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <ul className="upload-zone-specs">
        <li>
          <strong>Hỗ trợ chọn nhiều tệp cùng lúc:</strong> gộp tự động câu hỏi theo thứ tự tệp, vẫn giữ riêng tệp gốc để cắt lại hình minh họa cho từng câu.
        </li>
        <li>
          <strong>File Word (.docx):</strong> tự giải mã công thức MathType, OMML, ảnh và bảng trực tiếp.
        </li>
        <li>
          <strong>File PDF / Ảnh:</strong> đọc bằng AI theo từng cụm 2 trang — hỗ trợ tệp nhiều trang không giới hạn 3,8 MB, tự cắt đồ thị &amp; bảng biến thiên, giữ nguyên bảng số liệu.
        </li>
      </ul>

      {scannedPdfFile && onSwitchToAi ? (
        <div className="upload-zone-alert" role="alert">
          <div className="row-wrap">
            <AlertTriangleIcon size={16} />
            <span>
              Tệp <strong>{scannedPdfFile.name}</strong> là bản PDF scan ảnh nên không có lớp văn bản trực tiếp.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isBusy}
            onClick={() => onSwitchToAi(scannedPdfFile)}
          >
            Đọc tệp này bằng AI
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ImportedQuestionsEditor({
  questions,
  onChange,
  fileName,
  sourceFile = null,
  subject = "",
  gradeLevel = "12",
  hasComplexMathType = false,
  onSwitchToAi = null,
  switchingToAi = false,
  onClear,
  onUploadImage,
  focusMissingSignal = 0,
  validationNotice = ""
}) {
  const [filterMode, setFilterMode] = useState("all");
  const [pinnedMissingIndices, setPinnedMissingIndices] = useState([]);
  const [activePasteIdx, setActivePasteIdx] = useState(null);
  const [uploadingIdx, setUploadingIdx] = useState(null);
  const [cropTargetIdx, setCropTargetIdx] = useState(null);
  const [solvingAi, setSolvingAi] = useState(false);
  const [solvingIdx, setSolvingIdx] = useState(null);
  const [solveProgress, setSolveProgress] = useState(null);
  const [openPassageMap, setOpenPassageMap] = useState({});
  const [openImageMap, setOpenImageMap] = useState({});
  const [openExpMap, setOpenExpMap] = useState({});
  const listRef = useRef(null);
  const lastFocusSignalRef = useRef(focusMissingSignal);
  const { toast, confirm } = useFeedback();

  const distinctSourceFiles = new Set(
    questions.map((q) => q?.sourceFileName).filter(Boolean)
  );
  const hasMultipleSourceFiles = distinctSourceFiles.size > 1;
  const mcCount = questions.filter((q) => q.question_type === "multiple_choice").length;
  const tfCount = questions.filter((q) => q.question_type === "true_false").length;
  const saCount = questions.filter((q) => q.question_type === "short_answer").length;
  const extractedFigureCount = questions.filter((q) =>
    Boolean(q.localPreviewUrl || q.localImageBlob || q.image_url || q.imageUrl || q.svg_code || q.svgCode)
  ).length;
  const mathCount = questions.reduce((acc, q) => {
    const countIn = (s) => (String(s || "").match(/\$[^$]+\$/g) || []).length;
    let total = countIn(q.text) + countIn(q.explanation);
    for (const o of q.options || []) total += countIn(o.text);
    return acc + total;
  }, 0);
  const isQuestionNeedsCheck = (q) =>
    !q.answerDetected ||
    (q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer)) ||
    Boolean(q.needsMathCheck);

  const missingCount = questions.filter(
    (q) =>
      !q.answerDetected ||
      (q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer))
  ).length;
  const checkCount = questions.filter(isQuestionNeedsCheck).length;

  const pinnedMissingSet = new Set(pinnedMissingIndices);

  const enterMissingFilter = () => {
    const snapshot = [];
    questions.forEach((q, idx) => {
      if (isQuestionNeedsCheck(q)) snapshot.push(idx);
    });
    setPinnedMissingIndices(snapshot);
    setFilterMode("missing");
  };

  const exitMissingFilter = () => {
    setPinnedMissingIndices([]);
    setFilterMode("all");
  };

  useEffect(() => {
    if (filterMode !== "missing") return;
    const hasAnyVisible = questions.some(
      (q, idx) => isQuestionNeedsCheck(q) || pinnedMissingSet.has(idx)
    );
    if (!hasAnyVisible) {
      setPinnedMissingIndices([]);
      setFilterMode("all");
    }
  }, [questions, filterMode, pinnedMissingIndices]);

  useEffect(() => {
    if (focusMissingSignal > 0 && focusMissingSignal !== lastFocusSignalRef.current) {
      lastFocusSignalRef.current = focusMissingSignal;
      if (missingCount > 0 || checkCount > 0) {
        enterMissingFilter();
        if (listRef.current) {
          listRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    }
  }, [focusMissingSignal]);

  const updateAt = (index, updater) => {
    const next = questions.map((item, idx) => (idx === index ? updater(item) : item));
    onChange(next);
  };

  const removeAt = (index) => {
    const target = questions[index];
    if (target?.localPreviewUrl) revokePreviewUrl(target.localPreviewUrl);
    setPinnedMissingIndices((prev) =>
      prev
        .filter((i) => i !== index)
        .map((i) => (i > index ? i - 1 : i))
    );
    onChange(questions.filter((_, idx) => idx !== index));
  };

  const handleAttachImage = async (index, file) => {
    if (!file || !onUploadImage) return;
    setUploadingIdx(index);
    try {
      const storageUrl = await onUploadImage(file);
      updateAt(index, (cur) => {
        if (cur?.localPreviewUrl) revokePreviewUrl(cur.localPreviewUrl);
        return {
          ...cur,
          localImageBlob: null,
          localPreviewUrl: null,
          image_url: storageUrl,
          imageUrl: storageUrl
        };
      });
      toast.success("Đã đính kèm hình minh họa.");
    } catch (err) {
      toast.error(err?.message || "Không thể đính kèm hình minh họa. Kiểm tra kết nối và thử lại.");
    } finally {
      setUploadingIdx(null);
    }
  };

  const handleApplyCroppedRegion = ({ blob, previewUrl, figureBox }) => {
    if (cropTargetIdx === null) return;
    const idx = cropTargetIdx;
    updateAt(idx, (cur) => {
      if (cur?.localPreviewUrl) revokePreviewUrl(cur.localPreviewUrl);
      return {
        ...cur,
        localImageBlob: blob,
        localPreviewUrl: previewUrl,
        sourceMediaPath: figureBox?.mediaPath || cur?.sourceMediaPath || null,
        image_url: null,
        imageUrl: null,
        figure_box: figureBox
      };
    });
    setCropTargetIdx(null);
    toast.success("Đã gắn hình cắt vào câu hỏi.");
  };

  useEffect(() => {
    if (activePasteIdx === null || !onUploadImage) return undefined;
    const onWindowPaste = (e) => {
      const imgFile = extractClipboardImage(e);
      if (!imgFile) return;
      e.preventDefault();
      handleAttachImage(activePasteIdx, imgFile);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [activePasteIdx, onUploadImage, questions]);

  const handleSolveWithAI = async (targetIndices = null) => {
    if (solvingAi || switchingToAi) return;
    setSolvingAi(true);
    setSolvingIdx(Array.isArray(targetIndices) && targetIndices.length === 1 ? targetIndices[0] : null);
    setSolveProgress({
      percent: 8,
      message:
        Array.isArray(targetIndices) && targetIndices.length === 1
          ? `AI đang giải câu ${targetIndices[0] + 1}…`
          : `AI đang giải ${missingCount} câu chưa có đáp án…`
    });
    try {
      const result = await solveQuestionsWithAI(questions, {
        indices: targetIndices,
        subject,
        gradeLevel,
        onProgress: (info) => setSolveProgress(info)
      });
      onChange(result.questions);
      if (result.solvedCount > 0) {
        toast.success(
          `AI đã giải ${result.solvedCount} câu hỏi kèm lời giải. Rà soát lại đáp án trước khi lưu.`
        );
      } else {
        toast.info("Không có câu hỏi nào được bổ sung đáp án mới.");
      }
    } catch (err) {
      toast.error(
        err?.message || "Không thể giải đáp án bằng AI lúc này. Kiểm tra kết nối và thử lại."
      );
    } finally {
      setSolvingAi(false);
      setSolvingIdx(null);
      setSolveProgress(null);
    }
  };

  const handleRequestClear = async () => {
    if (!onClear) return;
    if (questions.length > 0) {
      const ok = await confirm({
        title: `Bỏ ${questions.length} câu hỏi đang xem trước?`,
        description:
          "Các câu hỏi vừa trích xuất và những chỉnh sửa đáp án chưa lưu sẽ bị xóa.",
        confirmLabel: "Bỏ danh sách",
        cancelLabel: "Tiếp tục kiểm tra",
        variant: "danger"
      });
      if (!ok) return;
    }
    revokeQuestionsPreviewUrls(questions);
    onClear();
  };

  return (
    <div className="stack-md" ref={listRef}>
      <div className="well anti-cheat-bar">
        <div className="row-wrap">
          {fileName ? <span className="tag tag-accent">{fileName}</span> : null}
          <span className="tag num">
            Tổng {questions.length} câu ({mcCount} P.I, {tfCount} P.II, {saCount} P.III)
          </span>
          {extractedFigureCount > 0 ? (
            <span className="tag tag-accent num">
              Đã tách {extractedFigureCount} hình minh họa
            </span>
          ) : null}
          {mathCount > 0 ? (
            <span className="tag num">
              Đã chuyển đổi {mathCount} công thức toán
            </span>
          ) : null}
          {missingCount > 0 ? (
            <span className="tag tag-warning num">Cần kiểm tra đáp án: {missingCount} câu</span>
          ) : (
            <span className="tag tag-success">
              <CheckCircleIcon size={13} />
              <span>Đã nhận diện đủ 100% đáp án</span>
            </span>
          )}
        </div>

        <div className="row-wrap">
          {missingCount > 0 ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={solvingAi || switchingToAi}
              aria-busy={solvingAi ? "true" : undefined}
              onClick={() => handleSolveWithAI(null)}
            >
              <span>
                {solvingAi && solvingIdx === null
                  ? "AI đang giải đáp án…"
                  : `Giải đáp án bằng AI (${missingCount} câu)`}
              </span>
            </button>
          ) : null}
          {checkCount > 0 || filterMode === "missing" ? (
            <div className="segmented" role="group" aria-label="Lọc câu hỏi cần kiểm tra">
              <button
                type="button"
                className={`seg-btn ${filterMode === "all" ? "is-active" : ""}`}
                onClick={exitMissingFilter}
              >
                Tất cả ({questions.length})
              </button>
              <button
                type="button"
                className={`seg-btn ${filterMode === "missing" ? "is-active" : ""}`}
                onClick={enterMissingFilter}
              >
                Cần kiểm tra ({checkCount})
              </button>
            </div>
          ) : null}
          {onClear ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleRequestClear}>
              <XIcon size={15} />
              <span>Chọn tệp khác</span>
            </button>
          ) : null}
        </div>
      </div>

      {solvingAi && solveProgress ? (
        <div className="upload-zone-alert" role="status" aria-live="polite">
          <div className="stack-xs" style={{ width: "100%" }}>
            <span className="page-sub">{solveProgress.message}</span>
            <div className="analytics-progress-track">
              <div
                className="analytics-progress-fill"
                style={{ width: `${solveProgress.percent || 10}%` }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {hasComplexMathType && sourceFile && onSwitchToAi ? (
        <div className="upload-zone-alert" role="status">
          <div className="row-wrap">
            <AlertTriangleIcon size={16} />
            <span>
              Tệp PDF này có công thức phân số hoặc tích phân nhiều tầng xuất từ MathType. Đọc lại bằng AI nếu thấy một số ký hiệu bị rời dòng.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={switchingToAi}
            onClick={() => onSwitchToAi(sourceFile)}
          >
            {switchingToAi ? "AI đang phân tích đề…" : "Đọc lại tệp này bằng AI"}
          </button>
        </div>
      ) : null}

      {validationNotice && missingCount > 0 ? (
        <div className="field-error" role="alert">
          {validationNotice}
        </div>
      ) : null}

      <div className="stack-sm">
        {questions.map((q, idx) => {
          const isInvalidSa =
            q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer);
          const needsAttention = !q.answerDetected || isInvalidSa;
          const needsCheck = needsAttention || Boolean(q.needsMathCheck);
          if (filterMode === "missing" && !needsCheck && !pinnedMissingSet.has(idx)) return null;

          const meta = getQuestionTypeMeta(q.question_type);
          const sourceLabel = SOURCE_LABELS[q.answerSource] || SOURCE_LABELS.missing;
          const prevPassage = idx > 0 ? questions[idx - 1]?.passage : null;
          const hasPassage = Boolean(q.passage && String(q.passage).trim());
          const isSharedWithPrev = hasPassage && prevPassage === q.passage;
          const noteText = q.image_note || q.imageNote || "";
          const previewSrc = q.localPreviewUrl || q.image_url || q.imageUrl || "";
          const svgCode = q.svg_code || q.svgCode || "";
          const hasMedia = Boolean(previewSrc || svgCode);
          const showImageBox = Boolean(noteText || hasMedia || openImageMap[idx]);
          const isPasteActive = activePasteIdx === idx;
          const isUploadingImg = uploadingIdx === idx;
          const hasExplanation = Boolean(q.explanation && String(q.explanation).trim());
          const showExplanation = Boolean(openExpMap[idx]);
          const qSourceFile = q.sourceFile || sourceFile;
          const qCanCropSource = canCropFromSourceFile(qSourceFile);
          const qIsDocxSource = isDocxSourceFile(qSourceFile);

          return (
            <article key={idx} className="surface-card stack-sm">
              <div className="question-head">
                <div className="row-wrap">
                  <strong className="question-number num">Câu {idx + 1}</strong>
                  <span className="tag tag-accent">
                    {meta.partLabel}: {meta.shortLabel}
                  </span>
                  {hasMultipleSourceFiles && q.sourceFileName ? (
                    <span className="tag" title={q.sourceFileName}>
                      {q.sourceFileName}
                    </span>
                  ) : null}
                  {hasPassage ? (
                    <span className="tag">
                      {isSharedWithPrev ? "Dùng chung đoạn văn phía trên" : "Có đoạn văn đọc hiểu"}
                    </span>
                  ) : null}
                  {noteText && !hasMedia ? (
                    <span className="tag tag-warning">Cần bổ sung hình</span>
                  ) : null}
                  {q.needsMathCheck ? (
                    <span className="tag tag-warning">Cần kiểm tra lại công thức</span>
                  ) : null}
                  <span
                    className={`tag ${
                      needsAttention
                        ? "tag-warning"
                        : q.answerSource === "ai_solved"
                          ? "tag-accent"
                          : "tag-success"
                    }`}
                  >
                    {isInvalidSa ? "Nhập đáp số Phần III (tối đa 4 ký tự)" : sourceLabel}
                  </span>
                </div>
                <div className="row-wrap">
                  {needsAttention ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={solvingAi || switchingToAi}
                      aria-label={`Giải câu ${idx + 1} bằng AI`}
                      onClick={() => handleSolveWithAI([idx])}
                    >
                      {solvingAi && solvingIdx === idx ? "Đang giải…" : "Giải câu này bằng AI"}
                    </button>
                  ) : null}
                  {!hasPassage && !openPassageMap[idx] ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setOpenPassageMap((prev) => ({ ...prev, [idx]: true }))}
                    >
                      + Thêm đoạn văn đọc hiểu
                    </button>
                  ) : null}
                  {qCanCropSource && !hasMedia ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCropTargetIdx(idx)}
                    >
                      {qIsDocxSource ? "Chọn hình từ tệp Word" : "Chọn vùng hình từ trang đề"}
                    </button>
                  ) : null}
                  {onUploadImage && !showImageBox ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setOpenImageMap((prev) => ({ ...prev, [idx]: true }));
                        setActivePasteIdx(idx);
                      }}
                    >
                      + Chèn hình
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      setOpenExpMap((prev) => ({ ...prev, [idx]: !prev[idx] }))
                    }
                  >
                    {showExplanation
                      ? "Ẩn lời giải"
                      : hasExplanation
                      ? "Xem / sửa lời giải"
                      : "+ Thêm lời giải"}
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => removeAt(idx)}
                    aria-label={`Xóa câu ${idx + 1} khỏi danh sách nhập`}
                  >
                    <TrashIcon size={16} />
                  </button>
                </div>
              </div>

              {(hasPassage && !isSharedWithPrev) || openPassageMap[idx] ? (
                <div className="field">
                  <div className="auth-row">
                    <label className="field-label" htmlFor={`imp-q-passage-${idx}`}>
                      Đoạn văn / Ngữ liệu đọc hiểu
                    </label>
                    <div className="row-wrap">
                      <RichTextToolbar
                        targetId={`imp-q-passage-${idx}`}
                        ariaLabel="Định dạng chữ đoạn văn"
                        onApply={(nextVal) => {
                          const oldVal = q.passage;
                          onChange(
                            questions.map((item, k) =>
                              k === idx || (oldVal && item.passage === oldVal)
                                ? { ...item, passage: nextVal }
                                : item
                            )
                          );
                        }}
                      />
                      {!hasPassage ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            setOpenPassageMap((prev) => {
                              const next = { ...prev };
                              delete next[idx];
                              return next;
                            })
                          }
                        >
                          Ẩn
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <textarea
                    id={`imp-q-passage-${idx}`}
                    className="field-textarea passage-textarea"
                    rows={5}
                    placeholder="Ví dụ: Đọc đoạn thông tin sau và trả lời các câu hỏi từ câu 1 đến câu 4…"
                    value={q.passage || ""}
                    onChange={(e) => {
                      const oldVal = q.passage;
                      const nextVal = e.target.value;
                      onChange(
                        questions.map((item, k) =>
                          k === idx || (oldVal && item.passage === oldVal)
                            ? { ...item, passage: nextVal }
                            : item
                        )
                      );
                    }}
                  />
                  <span className="field-help">
                    Nội dung chỉnh sửa được áp dụng đồng thời cho các câu dùng chung đoạn văn này. Bôi đen chữ rồi bấm B / U / B+U để in đậm hoặc gạch chân từ cần hỏi.
                  </span>
                  {hasRichFormatting(q.passage) ? (
                    <div className="math-preview-box">
                      <span className="page-sub">Xem trước đoạn văn:</span>
                      <MathText text={q.passage} />
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="field">
                <div className="auth-row">
                  <label className="field-label" htmlFor={`imp-q-text-${idx}`}>
                    Nội dung câu {idx + 1}
                  </label>
                  <RichTextToolbar
                    targetId={`imp-q-text-${idx}`}
                    ariaLabel={`Định dạng chữ câu ${idx + 1}`}
                    onApply={(nextVal) =>
                      updateAt(idx, (cur) => ({ ...cur, text: nextVal }))
                    }
                  />
                </div>
                <textarea
                  id={`imp-q-text-${idx}`}
                  className="field-textarea"
                  value={q.text}
                  onChange={(e) =>
                    updateAt(idx, (cur) => ({ ...cur, text: e.target.value }))
                  }
                />
                {hasRichFormatting(q.text) ? (
                  <div className="math-preview-box">
                    <MathText text={q.text} />
                  </div>
                ) : null}
              </div>

              {showImageBox ? (
                <div
                  className={`question-image-editor ${isPasteActive ? "is-paste-active" : ""}`}
                  tabIndex={0}
                  onFocus={() => setActivePasteIdx(idx)}
                  onClick={() => setActivePasteIdx(idx)}
                >
                  <div className="question-image-actions">
                    <span className="field-label">
                      Hình minh họa
                      {isPasteActive ? " (Đang chọn: nhấn Ctrl + V để dán ảnh)" : ""}
                    </span>
                    <div className="row-wrap">
                      {qCanCropSource || previewSrc ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isUploadingImg}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCropTargetIdx(idx);
                          }}
                        >
                          {hasMedia
                            ? qIsDocxSource || !qCanCropSource
                              ? "Cắt lại vùng ảnh"
                              : "Cắt lại từ trang đề"
                            : qIsDocxSource
                              ? "Chọn hình từ tệp Word"
                              : "Chọn vùng hình từ trang đề"}
                        </button>
                      ) : null}
                      {onUploadImage ? (
                        <label
                          className="btn btn-secondary btn-sm"
                          aria-disabled={isUploadingImg ? "true" : undefined}
                          aria-busy={isUploadingImg ? "true" : undefined}
                        >
                          <UploadIcon size={15} />
                          <span>
                            {isUploadingImg
                              ? "Đang tải ảnh…"
                              : hasMedia
                              ? "Thay ảnh khác"
                              : "Chọn tệp ảnh"}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                            className="sr-only"
                            disabled={isUploadingImg}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = "";
                              if (f) handleAttachImage(idx, f);
                            }}
                          />
                        </label>
                      ) : null}
                      {hasMedia ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isUploadingImg}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateAt(idx, (cur) => {
                              if (cur?.localPreviewUrl) revokePreviewUrl(cur.localPreviewUrl);
                              return {
                                ...cur,
                                localImageBlob: null,
                                localPreviewUrl: null,
                                image_url: null,
                                imageUrl: null,
                                svg_code: null,
                                svgCode: null
                              };
                            });
                          }}
                        >
                          <TrashIcon size={15} />
                          <span>Xóa hình</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {noteText && !hasMedia ? (
                    <div className="image-note-hint">
                      <strong>Đề gốc có hình vẽ:</strong> {noteText}
                    </div>
                  ) : null}

                  {hasMedia ? (
                    <QuestionMedia
                      question={{ imageUrl: previewSrc, svgCode }}
                      alt={`Hình minh họa Câu ${idx + 1}`}
                      allowLocalPreview
                    />
                  ) : (
                    <span className="page-sub">
                      {qCanCropSource
                        ? qIsDocxSource
                          ? "Bấm Chọn hình từ tệp Word, hoặc dán ảnh trực tiếp bằng Ctrl + V / chọn tệp PNG, JPG, WEBP, SVG."
                          : "Bấm Chọn vùng hình từ trang đề, hoặc dán ảnh trực tiếp bằng Ctrl + V / chọn tệp PNG, JPG, WEBP, SVG."
                        : "Bấm vào khung này rồi nhấn Ctrl + V để dán ảnh chụp màn hình, hoặc chọn tệp PNG, JPG, WEBP, SVG."}
                    </span>
                  )}
                </div>
              ) : null}

              {q.question_type === "short_answer" ? (
                <div className="sa-sheet">
                  <div className="sa-input-wrap">
                    <label className="field-label" htmlFor={`imp-sa-${idx}`}>
                      Đáp số Phần III (tối đa 4 ký tự)
                    </label>
                    <input
                      id={`imp-sa-${idx}`}
                      type="text"
                      inputMode="decimal"
                      maxLength={4}
                      className="field-input num"
                      placeholder="Ví dụ: -2,5"
                      aria-invalid={isInvalidSa ? "true" : undefined}
                      value={q.short_answer || ""}
                      onChange={(e) => {
                        const val = sanitizeShortAnswer(e.target.value);
                        updateAt(idx, (cur) => ({
                          ...cur,
                          short_answer: val,
                          answerDetected: isValidShortAnswerFormat(val),
                          answerSource: "manual"
                        }));
                      }}
                    />
                    <span className="field-help">
                      Chấp nhận chữ số, dấu âm (-) ở đầu và dấu phẩy thập phân.
                    </span>
                  </div>
                </div>
              ) : q.question_type === "true_false" ? (
                <div className="tf-list">
                  {(q.options || []).map((opt, oIdx) => (
                    <div key={opt.code || oIdx} className="stack-sm">
                      <div className="tf-row">
                        <div className="tf-statement">
                          <span className="option-keycap">{opt.code}</span>
                          <input
                            type="text"
                            className="field-input"
                            aria-label={`Nội dung ý ${opt.code}`}
                            value={opt.text}
                            onChange={(e) =>
                              updateAt(idx, (cur) => ({
                                ...cur,
                                options: cur.options.map((o, k) =>
                                  k === oIdx ? { ...o, text: e.target.value } : o
                                )
                              }))
                            }
                          />
                        </div>
                        <div className="tf-controls">
                          <button
                            type="button"
                            className={`tf-choice ${opt.is_correct ? "is-true-selected" : ""}`}
                            onClick={() =>
                              updateAt(idx, (cur) => ({
                                ...cur,
                                answerDetected: true,
                                answerSource: "manual",
                                options: cur.options.map((o, k) =>
                                  k === oIdx ? { ...o, is_correct: true } : o
                                )
                              }))
                            }
                          >
                            Đúng
                          </button>
                          <button
                            type="button"
                            className={`tf-choice ${!opt.is_correct ? "is-false-selected" : ""}`}
                            onClick={() =>
                              updateAt(idx, (cur) => ({
                                ...cur,
                                answerDetected: true,
                                answerSource: "manual",
                                options: cur.options.map((o, k) =>
                                  k === oIdx ? { ...o, is_correct: false } : o
                                )
                              }))
                            }
                          >
                            Sai
                          </button>
                        </div>
                      </div>
                      {/[$\\]/.test(opt.text || "") ? (
                        <div className="math-preview-box">
                          <MathText text={opt.text} />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="split-equal">
                  {(q.options || []).map((opt, oIdx) => (
                    <div key={opt.code || oIdx} className="stack-sm">
                      <div
                        className={`option-row option-review ${opt.is_correct ? "is-correct" : ""}`}
                      >
                        <input
                          type="radio"
                          name={`imp-mc-correct-${idx}`}
                          checked={Boolean(opt.is_correct)}
                          onChange={() =>
                            updateAt(idx, (cur) => ({
                              ...cur,
                              answerDetected: true,
                              answerSource: "manual",
                              options: cur.options.map((o, k) => ({
                                ...o,
                                is_correct: k === oIdx
                              }))
                            }))
                          }
                          aria-label={`Chọn ${opt.code} làm đáp án đúng`}
                        />
                        <span className="option-keycap">{opt.code}</span>
                        <input
                          type="text"
                          className="field-input"
                          aria-label={`Phương án ${opt.code}`}
                          value={opt.text}
                          onChange={(e) =>
                            updateAt(idx, (cur) => ({
                              ...cur,
                              options: cur.options.map((o, k) =>
                                k === oIdx ? { ...o, text: e.target.value } : o
                              )
                            }))
                          }
                        />
                      </div>
                      {/[$\\]/.test(opt.text || "") ? (
                        <div className="math-preview-box">
                          <MathText text={opt.text} />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {showExplanation ? (
                <div className="field">
                  <label className="field-label" htmlFor={`imp-q-exp-${idx}`}>
                    Lời giải chi tiết (tùy chọn)
                  </label>
                  <textarea
                    id={`imp-q-exp-${idx}`}
                    className="field-textarea"
                    rows={3}
                    placeholder="Ví dụ: Đạo hàm y' = 3x^2 - 3 = 0 ⇔ x = ±1."
                    value={q.explanation || ""}
                    onChange={(e) =>
                      updateAt(idx, (cur) => ({ ...cur, explanation: e.target.value }))
                    }
                  />
                  {/[$\\]/.test(q.explanation || "") ? (
                    <div className="math-preview-box">
                      <MathText text={q.explanation} />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <FigureRegionCropModal
        open={cropTargetIdx !== null}
        sourceFile={
          cropTargetIdx !== null
            ? questions[cropTargetIdx]?.sourceFile || sourceFile
            : sourceFile
        }
        initialPage={
          cropTargetIdx !== null ? questions[cropTargetIdx]?.figure_box?.page || 1 : 1
        }
        initialMediaPath={
          cropTargetIdx !== null ? questions[cropTargetIdx]?.sourceMediaPath || "" : ""
        }
        fallbackImageSrc={
          cropTargetIdx !== null
            ? questions[cropTargetIdx]?.localPreviewUrl ||
              questions[cropTargetIdx]?.image_url ||
              questions[cropTargetIdx]?.imageUrl ||
              ""
            : ""
        }
        preferFallbackImage={
          cropTargetIdx !== null
            ? Boolean(
                questions[cropTargetIdx]?.image_url ||
                  questions[cropTargetIdx]?.imageUrl
              )
            : false
        }
        questionNumber={cropTargetIdx !== null ? cropTargetIdx + 1 : 1}
        onCropped={handleApplyCroppedRegion}
        onClose={() => setCropTargetIdx(null)}
      />
    </div>
  );
}

export function ExamFileImportModal({
  open,
  fileName,
  sourceFile = null,
  hasComplexMathType = false,
  onSwitchToAi = null,
  switchingToAi = false,
  questions,
  onChangeQuestions,
  onConfirm,
  onCancel,
  saving,
  savingLabel = "",
  confirmLabel = "Lưu vào ngân hàng câu hỏi",
  subject = "",
  subjectOptions = [],
  lockedSubject = "",
  onChangeSubject,
  newSubject = "",
  onChangeNewSubject,
  gradeLevel = "12",
  onChangeGradeLevel,
  semester = "1",
  onChangeSemester,
  onUploadImage,
  focusMissingSignal = 0,
  validationNotice = "",
  subjectError = "",
  partialNotice = null
}) {
  const { confirm } = useFeedback();

  if (!open) return null;

  const destinationSubject = lockedSubject || (newSubject || "").trim() || subject;

  const handleRequestClose = async () => {
    if (saving) return;
    if (questions.length > 0) {
      const ok = await confirm({
        title: `Bỏ ${questions.length} câu hỏi đang xem trước?`,
        description:
          "Các câu hỏi vừa trích xuất và những chỉnh sửa đáp án chưa lưu sẽ bị xóa.",
        confirmLabel: "Bỏ danh sách",
        cancelLabel: "Tiếp tục kiểm tra",
        variant: "danger"
      });
      if (!ok) return;
    }
    revokeQuestionsPreviewUrls(questions);
    onCancel();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleRequestClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <div>
            <h2 id="import-preview-modal-title">Xem trước & kiểm tra câu hỏi từ tệp</h2>
            <p className="page-sub">
              Kiểm tra đáp án, hình minh họa và môn học đích trước khi lưu vào Ngân hàng câu hỏi.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            disabled={saving}
            onClick={handleRequestClose}
            aria-label="Đóng hộp thoại xem trước"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="modal-scroll">
          {partialNotice ? (
            <div className="import-partial-banner" role="status">
              <AlertTriangleIcon size={18} />
              <div className="import-partial-banner-body">
                <strong>
                  {partialNotice.aborted
                    ? "Đã dừng quét theo yêu cầu — giữ lại các câu đã đọc"
                    : "Quét dừng giữa chừng — đã tự động giữ lại kết quả"}
                </strong>
                <p>{partialNotice.message}</p>
                {partialNotice.resumeRange ? (
                  <p className="import-partial-resume">
                    Phạm vi trang còn lại để quét tiếp sau:{" "}
                    <code>{partialNotice.resumeRange}</code>
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {lockedSubject || onChangeSubject || onChangeGradeLevel ? (
            <div className="import-dest-bar stack-sm">
              <div className="split-2">
                {lockedSubject ? (
                  <div className="field">
                    <span className="field-label">Bộ môn phụ trách</span>
                    <div className="well" style={{ padding: "8px 12px" }}>
                      <strong>{lockedSubject}</strong>
                    </div>
                  </div>
                ) : onChangeSubject ? (
                  <div className="field">
                    <label className="field-label" htmlFor="modal-dest-subject">
                      Môn học lưu vào Ngân hàng câu hỏi
                    </label>
                    <select
                      id="modal-dest-subject"
                      className="field-select"
                      value={subject}
                      aria-invalid={subjectError ? "true" : undefined}
                      onChange={(e) => onChangeSubject(e.target.value)}
                    >
                      <option value="">Chọn môn học…</option>
                      {subjectOptions.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {subjectError ? (
                      <div className="field-error" role="alert">
                        {subjectError}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {onChangeGradeLevel ? (
                  <div className="field">
                    <label className="field-label" htmlFor="modal-dest-grade">
                      Khối lớp
                    </label>
                    <select
                      id="modal-dest-grade"
                      className="field-select"
                      value={gradeLevel}
                      onChange={(e) => onChangeGradeLevel(e.target.value)}
                    >
                      {GRADE_LEVELS.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {onChangeSemester ? (
                  <div className="field">
                    <label className="field-label" htmlFor="modal-dest-semester">
                      Học kỳ
                    </label>
                    <select
                      id="modal-dest-semester"
                      className="field-select"
                      value={semester}
                      onChange={(e) => onChangeSemester(e.target.value)}
                    >
                      {SEMESTERS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>

              {onChangeNewSubject ? (
                <div className="field">
                  <label className="field-label" htmlFor="modal-dest-new-subject">
                    Hoặc tạo tên môn / chuyên đề mới (tùy chọn)
                  </label>
                  <input
                    id="modal-dest-new-subject"
                    type="text"
                    className="field-input"
                    placeholder="Ví dụ: Chuyên đề Hàm số 12"
                    value={newSubject}
                    onChange={(e) => onChangeNewSubject(e.target.value)}
                  />
                  <span className="field-help">
                    Để trống nếu lưu vào môn học đã chọn.
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          <ImportedQuestionsEditor
            questions={questions}
            onChange={onChangeQuestions}
            fileName={fileName}
            sourceFile={sourceFile}
            subject={destinationSubject}
            gradeLevel={gradeLevel}
            hasComplexMathType={hasComplexMathType}
            onSwitchToAi={onSwitchToAi}
            switchingToAi={switchingToAi}
            onUploadImage={onUploadImage}
            focusMissingSignal={focusMissingSignal}
            validationNotice={validationNotice}
          />
        </div>

        <div className="modal-head">
          <div className="row-wrap">
            <span className="page-sub num">Sẵn sàng lưu {questions.length} câu hỏi</span>
            {destinationSubject ? (
              <span className="tag tag-accent">
                {destinationSubject} · {getGradeLabel(gradeLevel)}
                {onChangeSemester && semester ? ` · ${getSemesterLabel(semester, { short: true })}` : ""}
              </span>
            ) : null}
          </div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={saving}
              onClick={handleRequestClose}
            >
              Đóng
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || questions.length === 0}
              onClick={onConfirm}
            >
              <SaveIcon size={16} />
              <span>{saving ? savingLabel || "Đang lưu…" : confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
