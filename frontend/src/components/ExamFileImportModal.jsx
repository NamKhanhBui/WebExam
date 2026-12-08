import React, { useState } from "react";
import { MathText } from "./MathText";
import { TrashIcon, UploadIcon, CheckCircleIcon, XIcon, SaveIcon } from "./Icons";
import {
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
  ai: "Nhận diện: AI Gemini",
  manual: "Đã chỉnh tay",
  missing: "Chưa rõ đáp án"
};

export function ExamUploadDropzone({ onFileSelected, onAiFileSelected, loading, label, hint }) {
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (loading) return;
    const f = e.dataTransfer?.files?.[0];
    if (f) onFileSelected(f);
  };

  return (
    <div
      className={`upload-zone ${dragging ? "is-dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!loading) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <UploadIcon size={22} />
      <strong>{label || "Tải đề thi từ tệp Word (.docx) hoặc PDF (.pdf)"}</strong>
      <p className="page-sub">
        {hint ||
          "Tự động nhận diện 3 phần GDPT 2018 và mọi kiểu đáp án: dấu *, highlight/tô màu, gạch chân, in đậm, dòng Đáp án hoặc Bảng đáp án riêng cuối đề."}
      </p>
      <div className="row-wrap">
        <label className="btn btn-secondary btn-sm">
          <span>{loading ? "Đang phân tích tệp…" : "Chọn tệp .docx / .pdf"}</span>
          <input
            type="file"
            accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={loading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) onFileSelected(f);
            }}
            className="sr-only"
          />
        </label>
        {onAiFileSelected ? (
          <label className="btn btn-primary btn-sm">
            <span>{loading ? "AI đang đọc đề…" : "Đọc PDF / Ảnh bằng AI"}</span>
            <input
              type="file"
              accept=".pdf,image/png,image/jpeg,image/webp,application/pdf"
              disabled={loading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) onAiFileSelected(f);
              }}
              className="sr-only"
            />
          </label>
        ) : null}
      </div>
    </div>
  );
}

export function ImportedQuestionsEditor({ questions, onChange, fileName, onClear }) {
  const [filterMode, setFilterMode] = useState("all");

  const mcCount = questions.filter((q) => q.question_type === "multiple_choice").length;
  const tfCount = questions.filter((q) => q.question_type === "true_false").length;
  const saCount = questions.filter((q) => q.question_type === "short_answer").length;
  const missingCount = questions.filter(
    (q) =>
      !q.answerDetected ||
      (q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer))
  ).length;

  const updateAt = (index, updater) => {
    const next = questions.map((item, idx) => (idx === index ? updater(item) : item));
    onChange(next);
  };

  const removeAt = (index) => {
    onChange(questions.filter((_, idx) => idx !== index));
  };

  return (
    <div className="stack-md">
      <div className="well anti-cheat-bar">
        <div className="row-wrap">
          {fileName ? <span className="tag tag-accent">{fileName}</span> : null}
          <span className="tag num">
            Tổng {questions.length} câu ({mcCount} P.I, {tfCount} P.II, {saCount} P.III)
          </span>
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
            <div className="segmented" role="group" aria-label="Lọc câu hỏi theo trạng thái đáp án">
              <button
                type="button"
                className={`seg-btn ${filterMode === "all" ? "is-active" : ""}`}
                onClick={() => setFilterMode("all")}
              >
                Tất cả ({questions.length})
              </button>
              <button
                type="button"
                className={`seg-btn ${filterMode === "missing" ? "is-active" : ""}`}
                onClick={() => setFilterMode("missing")}
              >
                Chưa rõ đáp án ({missingCount})
              </button>
            </div>
          ) : null}
          {onClear ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
              <XIcon size={15} />
              <span>Chọn tệp khác</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="stack-sm">
        {questions.map((q, idx) => {
          const isInvalidSa =
            q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer);
          const needsAttention = !q.answerDetected || isInvalidSa;
          if (filterMode === "missing" && !needsAttention) return null;

          const meta = getQuestionTypeMeta(q.question_type);
          const sourceLabel = SOURCE_LABELS[q.answerSource] || SOURCE_LABELS.missing;
          const prevPassage = idx > 0 ? questions[idx - 1]?.passage : null;
          const hasPassage = Boolean(q.passage && String(q.passage).trim());
          const isSharedWithPrev = hasPassage && prevPassage === q.passage;

          return (
            <article key={idx} className="surface-card stack-sm">
              <div className="question-head">
                <div className="row-wrap">
                  <strong className="question-number num">Câu {idx + 1}</strong>
                  <span className="tag tag-accent">
                    {meta.partLabel}: {meta.shortLabel}
                  </span>
                  {hasPassage ? (
                    <span className="tag">
                      {isSharedWithPrev ? "Dùng chung đoạn văn phía trên" : "Có đoạn văn đọc hiểu"}
                    </span>
                  ) : null}
                  <span className={`tag ${needsAttention ? "tag-warning" : "tag-success"}`}>
                    {isInvalidSa ? "Cần nhập đáp số (tối đa 4 ký tự)" : sourceLabel}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => removeAt(idx)}
                  aria-label={`Xóa câu ${idx + 1} khỏi danh sách nhập`}
                >
                  <TrashIcon size={16} />
                </button>
              </div>

              {hasPassage && !isSharedWithPrev ? (
                <div className="field">
                  <label className="field-label" htmlFor={`imp-q-passage-${idx}`}>
                    Đoạn văn / Ngữ liệu đọc hiểu (áp dụng cho nhóm câu hỏi cùng đoạn)
                  </label>
                  <textarea
                    id={`imp-q-passage-${idx}`}
                    className="field-textarea passage-textarea"
                    rows={6}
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
                </div>
              ) : null}

              <div className="field">
                <label className="sr-only" htmlFor={`imp-q-text-${idx}`}>
                  Nội dung câu {idx + 1}
                </label>
                <textarea
                  id={`imp-q-text-${idx}`}
                  className="field-textarea"
                  value={q.text}
                  onChange={(e) =>
                    updateAt(idx, (cur) => ({ ...cur, text: e.target.value }))
                  }
                />
                {/[$\\]/.test(q.text || "") ? (
                  <div className="math-preview-box">
                    <MathText text={q.text} />
                  </div>
                ) : null}
              </div>

              {q.question_type === "short_answer" ? (
                <div className="sa-sheet">
                  <div className="sa-input-wrap">
                    <label className="field-label" htmlFor={`imp-sa-${idx}`}>
                      Đáp số chuẩn Phần III (tối đa 4 ký tự, VD: -2,5 hoặc 1990)
                    </label>
                    <input
                      id={`imp-sa-${idx}`}
                      type="text"
                      inputMode="decimal"
                      maxLength={4}
                      className="field-input num"
                      placeholder="Nhập đáp số…"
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
                  </div>
                </div>
              ) : q.question_type === "true_false" ? (
                <div className="tf-list">
                  {(q.options || []).map((opt, oIdx) => (
                    <div key={opt.code || oIdx} className="tf-row">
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
                  ))}
                </div>
              ) : (
                <div className="split-equal">
                  {(q.options || []).map((opt, oIdx) => (
                    <div
                      key={opt.code || oIdx}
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
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function ExamFileImportModal({
  open,
  fileName,
  questions,
  onChangeQuestions,
  onConfirm,
  onCancel,
  saving,
  confirmLabel = "Lưu vào ngân hàng câu hỏi"
}) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onCancel();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <div>
            <h2 id="import-preview-modal-title">Xem trước & kiểm tra đáp án từ tệp</h2>
            <p className="page-sub">
              Kiểm tra hoặc điều chỉnh nhanh đáp án trước khi lưu chính thức vào hệ thống.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            disabled={saving}
            onClick={onCancel}
            aria-label="Đóng hộp thoại xem trước"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="modal-scroll">
          <ImportedQuestionsEditor
            questions={questions}
            onChange={onChangeQuestions}
            fileName={fileName}
          />
        </div>

        <div className="modal-head">
          <span className="page-sub num">Sẵn sàng lưu {questions.length} câu hỏi</span>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={saving}
              onClick={onCancel}
            >
              Hủy
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || questions.length === 0}
              onClick={onConfirm}
            >
              <SaveIcon size={16} />
              <span>{saving ? "Đang lưu…" : confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
