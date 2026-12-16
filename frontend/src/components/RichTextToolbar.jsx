import React from "react";
import { applyInlineFormatToSelection } from "../utils/inlineFormat";

/**
 * Thanh công cụ định dạng nhanh (In đậm, Gạch chân, Đậm + Gạch chân) gắn với một <textarea>.
 * Hỗ trợ bật/tắt định dạng trên đoạn chữ đang bôi đen (dùng cho dạng bài đồng nghĩa, trái nghĩa,
 * từ quy chiếu, câu gạch chân trong môn Tiếng Anh và nhấn mạnh ý trong các môn khác).
 */
export function RichTextToolbar({ targetId, onApply, ariaLabel = "Định dạng chữ" }) {
  const handleFormat = (formatType) => {
    const el = typeof document !== "undefined" ? document.getElementById(targetId) : null;
    if (!el) return;

    const currentVal = el.value ?? "";
    const start = typeof el.selectionStart === "number" ? el.selectionStart : currentVal.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
    const next = applyInlineFormatToSelection(currentVal, start, end, formatType);

    if (typeof onApply === "function") {
      onApply(next.value);
    } else {
      el.value = next.value;
    }

    requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      if (!target) return;
      target.focus();
      if (typeof target.setSelectionRange === "function") {
        target.setSelectionRange(next.selectionStart, next.selectionEnd);
      }
    });
  };

  return (
    <div className="rt-toolbar" role="toolbar" aria-label={ariaLabel}>
      <button
        type="button"
        className="rt-toolbar-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          handleFormat("bold");
        }}
        title="In đậm vùng đang chọn (**chữ**)"
        aria-label="In đậm"
      >
        <strong>B</strong>
      </button>
      <button
        type="button"
        className="rt-toolbar-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          handleFormat("underline");
        }}
        title="Gạch chân vùng đang chọn (<u>chữ</u>)"
        aria-label="Gạch chân"
      >
        <u>U</u>
      </button>
      <button
        type="button"
        className="rt-toolbar-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          handleFormat("bold_underline");
        }}
        title="In đậm và gạch chân (**<u>chữ</u>**) — chuẩn đề Tiếng Anh đồng nghĩa/trái nghĩa"
        aria-label="In đậm và gạch chân"
      >
        <strong>
          <u>B+U</u>
        </strong>
      </button>
    </div>
  );
}

export default RichTextToolbar;
