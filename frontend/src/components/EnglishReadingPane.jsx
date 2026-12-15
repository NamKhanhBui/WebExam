import React, { useState, useEffect, useRef } from "react";
import { MathText } from "./MathText";
import { BookOpenIcon, PinIcon, XIcon, ArrowRightIcon } from "./Icons";

const FONT_SIZE_CLASSES = ["reading-font-sm", "reading-font-md", "reading-font-lg"];

/**
 * Khung hiển thị bài đọc Tiếng Anh chia đôi màn hình (phong cách IELTS / TOEIC).
 * Cho phép ghim cố định bài đọc bên trái, chuyển nhanh giữa nhiều bài đọc,
 * tăng/giảm cỡ chữ và cuộn độc lập với danh sách câu hỏi bên phải.
 */
export function EnglishReadingPane({
  groups = [],
  activeGroup = null,
  isPinned = false,
  onSelectGroup,
  onTogglePin,
  onJumpToQuestions,
  onCloseSplit,
  className = ""
}) {
  const [fontStep, setFontStep] = useState(1);
  const bodyRef = useRef(null);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [activeGroup?.id]);

  if (!activeGroup) return null;

  const fontClass = FONT_SIZE_CLASSES[fontStep] || FONT_SIZE_CLASSES[1];

  return (
    <aside
      className={`reading-split-pane ${className}`.trim()}
      aria-label={`Bài đọc Tiếng Anh: ${activeGroup.title} (${activeGroup.rangeLabel})`}
    >
      <div className="reading-pane-header">
        <div className="reading-pane-top">
          <div className="reading-pane-heading">
            <span className="reading-pane-badge">
              <BookOpenIcon size={14} />
              <span>{activeGroup.title}</span>
            </span>
            <span className="reading-pane-range num">{activeGroup.rangeLabel}</span>
            {isPinned ? (
              <span className="tag tag-accent reading-pinned-chip">Đang ghim</span>
            ) : (
              <span className="reading-sync-hint">Tự chuyển theo câu hỏi</span>
            )}
          </div>

          <div className="reading-pane-actions">
            <button
              type="button"
              className={`btn btn-sm ${isPinned ? "btn-primary" : "btn-secondary"}`}
              onClick={() => onTogglePin?.(activeGroup.id)}
              aria-pressed={isPinned}
              title={
                isPinned
                  ? "Bỏ ghim để bài đọc tự động chuyển theo câu hỏi bạn đang làm"
                  : "Ghim cố định bài đọc này bên trái màn hình"
              }
            >
              <PinIcon size={14} filled={isPinned} />
              <span>{isPinned ? "Đã ghim" : "Ghim bài đọc"}</span>
            </button>

            <div className="reading-font-controls" role="group" aria-label="Cỡ chữ bài đọc">
              <button
                type="button"
                className="btn btn-secondary btn-sm reading-font-btn"
                onClick={() => setFontStep((s) => Math.max(0, s - 1))}
                disabled={fontStep === 0}
                aria-label="Giảm cỡ chữ bài đọc"
                title="Giảm cỡ chữ"
              >
                A-
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm reading-font-btn"
                onClick={() => setFontStep((s) => Math.min(FONT_SIZE_CLASSES.length - 1, s + 1))}
                disabled={fontStep === FONT_SIZE_CLASSES.length - 1}
                aria-label="Tăng cỡ chữ bài đọc"
                title="Tăng cỡ chữ"
              >
                A+
              </button>
            </div>

            {onCloseSplit ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm reading-close-btn"
                onClick={onCloseSplit}
                aria-label="Thu gọn khung bài đọc"
                title="Tắt chia đôi màn hình"
              >
                <XIcon size={15} />
              </button>
            ) : null}
          </div>
        </div>

        {groups.length > 1 ? (
          <div className="reading-pane-tabs" role="tablist" aria-label="Danh sách bài đọc trong phần thi">
            {groups.map((group) => {
              const selected = group.id === activeGroup.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`reading-tab-btn ${selected ? "is-active" : ""}`}
                  onClick={() => onSelectGroup?.(group)}
                >
                  <span>{group.title}</span>
                  <span className="reading-tab-range num">
                    {group.endIndex > group.startIndex
                      ? `${group.startIndex + 1}–${group.endIndex + 1}`
                      : `${group.startIndex + 1}`}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div ref={bodyRef} className={`reading-pane-body ${fontClass}`}>
        <div className="reading-pane-content">
          <MathText text={activeGroup.text} />
        </div>
      </div>

      <div className="reading-pane-footer">
        <span className="page-sub">
          {isPinned
            ? "Bài đọc đang được ghim cố định để đối chiếu khi làm câu hỏi bên phải."
            : "Bấm Ghim bài đọc để cố định đoạn văn này khi cuộn qua các câu hỏi."}
        </span>
        {onJumpToQuestions ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onJumpToQuestions(activeGroup)}
          >
            <span>Tới {activeGroup.rangeLabel}</span>
            <ArrowRightIcon size={14} />
          </button>
        ) : null}
      </div>
    </aside>
  );
}
