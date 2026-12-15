import React, { useState } from "react";
import { useLocation } from "react-router-dom";
import { useBackgroundImport } from "../context/BackgroundImportContext";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  DatabaseIcon,
  XIcon
} from "./Icons";

export function BackgroundImportWidget() {
  const {
    bankJob,
    previewOpen,
    cancelBankImport,
    clearBankJob,
    openBankPreview
  } = useBackgroundImport();
  const location = useLocation();
  const [minimized, setMinimized] = useState(false);

  if (!bankJob || bankJob.status === "idle") return null;

  const isOnReturnPage = location.pathname === bankJob.returnPath;

  // Khi đang mở modal xem trước ngay tại trang ngân hàng thì không hiện widget chồng lên
  if (isOnReturnPage && previewOpen) return null;

  // Khi đang chạy và người dùng đang đứng ngay tại trang Ngân hàng câu hỏi (dropzone đã hiển thị tiến trình đầy đủ)
  if (isOnReturnPage && bankJob.status === "running") return null;

  // Khi lỗi và đang ở trang Ngân hàng câu hỏi (toast đã báo)
  if (isOnReturnPage && bankJob.status === "error") return null;

  const percent = Math.max(
    0,
    Math.min(100, Number(bankJob.progress?.percent) || (bankJob.status === "ready" ? 100 : 8))
  );
  const extractedCount =
    bankJob.status === "ready"
      ? bankJob.questions.length
      : Number(bankJob.progress?.extractedSoFar) || 0;

  if (minimized && bankJob.status === "running") {
    return (
      <button
        type="button"
        className="bg-import-pill"
        onClick={() => setMinimized(false)}
        aria-label={`Mở rộng tiến trình quét ngầm ${percent}%`}
      >
        <DatabaseIcon size={15} />
        <span>Đang quét PDF · {percent}%</span>
        {extractedCount > 0 ? <span className="tag tag-accent">{extractedCount} câu</span> : null}
      </button>
    );
  }

  return (
    <aside
      className={`bg-import-widget is-${bankJob.status}${bankJob.partial ? " is-partial" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Tiến trình quét tệp chạy ngầm"
    >
      <div className="bg-import-head">
        <div className="bg-import-title-wrap">
          {bankJob.status === "running" ? (
            <DatabaseIcon size={16} />
          ) : bankJob.status === "ready" && !bankJob.partial ? (
            <CheckCircleIcon size={16} />
          ) : (
            <AlertTriangleIcon size={16} />
          )}
          <div className="bg-import-title-text">
            <strong>
              {bankJob.status === "running"
                ? "Đang quét ngầm vào Ngân hàng"
                : bankJob.status === "ready"
                  ? bankJob.partial
                    ? `Đã giữ lại ${extractedCount} câu hỏi`
                    : `Quét xong ${extractedCount} câu hỏi`
                  : "Quét ngầm gặp lỗi"}
            </strong>
            <span className="bg-import-filename" title={bankJob.fileName}>
              {bankJob.fileName}
            </span>
          </div>
        </div>

        <div className="bg-import-head-actions">
          {bankJob.status === "running" ? (
            <button
              type="button"
              className="btn-icon"
              onClick={() => setMinimized(true)}
              aria-label="Thu gọn bảng tiến trình"
              title="Thu gọn"
            >
              <span aria-hidden="true" style={{ fontWeight: 700, lineHeight: 1 }}>
                −
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-icon"
              onClick={clearBankJob}
              aria-label="Đóng thông báo quét ngầm"
              title="Đóng"
            >
              <XIcon size={15} />
            </button>
          )}
        </div>
      </div>

      {bankJob.status === "running" ? (
        <div className="bg-import-body">
          <div className="bg-import-meta">
            <span>{bankJob.progress?.message || "AI đang phân tích đề thi…"}</span>
            <strong>{percent}%</strong>
          </div>
          <div
            className="upload-ai-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className="upload-ai-progress-fill"
              style={{ width: `${Math.max(6, percent)}%` }}
            />
          </div>
          <div className="bg-import-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => cancelBankImport({ keepPartial: extractedCount > 0 })}
            >
              {extractedCount > 0 ? `Dừng & giữ ${extractedCount} câu` : "Hủy quét"}
            </button>
          </div>
        </div>
      ) : null}

      {bankJob.status === "ready" ? (
        <div className="bg-import-body">
          <p className="bg-import-desc">
            {bankJob.partial
              ? bankJob.partial.message
              : `Sẵn sàng rà soát đáp án và lưu ${extractedCount} câu vào Ngân hàng câu hỏi.`}
          </p>
          <div className="bg-import-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={openBankPreview}
            >
              Xem trước &amp; Lưu ({extractedCount} câu)
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={clearBankJob}
            >
              Bỏ qua
            </button>
          </div>
        </div>
      ) : null}

      {bankJob.status === "error" ? (
        <div className="bg-import-body">
          <p className="bg-import-desc">{bankJob.error}</p>
          <div className="bg-import-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={clearBankJob}
            >
              Đóng
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
