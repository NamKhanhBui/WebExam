import React, { useState } from "react";
import { useBrand } from "../context/BrandContext";
import {
  normalizeTargetClasses,
  parseIsoTimestampMs
} from "../../api/_examLogic.js";
import { ClockIcon, ShieldIcon, XIcon } from "./Icons";

export function isoToLocalDateTimeInput(iso) {
  const ms = parseIsoTimestampMs(iso);
  if (ms === null) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function localDateTimeInputToIso(val) {
  const s = String(val || "").trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function getScheduleRangeError(startAt, endAt) {
  const sMs = parseIsoTimestampMs(startAt);
  const eMs = parseIsoTimestampMs(endAt);
  if (sMs !== null && eMs !== null && eMs <= sMs) {
    return "Giờ đóng đề phải sau giờ mở đề. Chọn lại mốc thời gian kết thúc ca thi.";
  }
  return "";
}

export function ExamSessionConfigPanel({
  value,
  onChange,
  disabled = false,
  idPrefix = "session"
}) {
  const { brand } = useBrand();
  const [extraClassInput, setExtraClassInput] = useState("");

  const cfg = {
    exam_mode: value?.exam_mode === "official" ? "official" : "practice",
    target_classes: Array.isArray(value?.target_classes) ? value.target_classes : [],
    start_at: value?.start_at || null,
    end_at: value?.end_at || null,
    max_attempts: Number.isFinite(Number(value?.max_attempts)) ? Number(value.max_attempts) : 0,
    access_code: value?.access_code ?? "",
    show_answers_mode: ["immediately", "after_close", "score_only"].includes(
      value?.show_answers_mode
    )
      ? value.show_answers_mode
      : "immediately"
  };

  const brandClasses = normalizeTargetClasses(brand?.classList || []);
  const allKnownClasses = Array.from(new Set([...brandClasses, ...cfg.target_classes]));
  const isAllClasses = cfg.target_classes.length === 0;
  const rangeError = getScheduleRangeError(cfg.start_at, cfg.end_at);

  const patch = (updates) => {
    if (onChange) onChange({ ...value, ...updates });
  };

  const handleModeChange = (nextMode) => {
    if (nextMode === "official") {
      patch({
        exam_mode: "official",
        max_attempts: cfg.max_attempts === 0 ? 1 : cfg.max_attempts,
        show_answers_mode:
          cfg.show_answers_mode === "immediately" ? "after_close" : cfg.show_answers_mode,
        anti_cheat_enabled: true
      });
    } else {
      patch({ exam_mode: "practice" });
    }
  };

  const toggleClass = (cls) => {
    const exists = cfg.target_classes.includes(cls);
    const next = exists
      ? cfg.target_classes.filter((c) => c !== cls)
      : normalizeTargetClasses([...cfg.target_classes, cls]);
    patch({ target_classes: next });
  };

  const handleAddExtraClasses = () => {
    const added = normalizeTargetClasses(extraClassInput);
    if (added.length === 0) return;
    const merged = normalizeTargetClasses([...cfg.target_classes, ...added]);
    patch({ target_classes: merged });
    setExtraClassInput("");
  };

  const handleGeneratePin = () => {
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    patch({ access_code: pin, has_access_code: true });
  };

  const handleClearPin = () => {
    patch({ access_code: "", has_access_code: false });
  };

  return (
    <div className="stack-md">
      <div className="auth-row">
        <div>
          <h3>Cấu hình ca thi & phân lớp</h3>
          <p className="page-sub">
            Thiết lập chế độ thi, lớp được giao, khung giờ mở – đóng đề, Mã PIN phòng thi và cách công bố đáp án.
          </p>
        </div>
      </div>

      {/* Chế độ thi */}
      <div className="field">
        <span className="field-label">Chế độ ca thi</span>
        <div className="segmented" role="group" aria-label="Chọn chế độ ca thi">
          <button
            type="button"
            className={`seg-btn ${cfg.exam_mode === "practice" ? "is-active" : ""}`}
            aria-pressed={cfg.exam_mode === "practice"}
            disabled={disabled}
            onClick={() => handleModeChange("practice")}
          >
            Luyện tập tự do
          </button>
          <button
            type="button"
            className={`seg-btn ${cfg.exam_mode === "official" ? "is-active" : ""}`}
            aria-pressed={cfg.exam_mode === "official"}
            disabled={disabled}
            onClick={() => handleModeChange("official")}
          >
            <ShieldIcon size={14} />
            <span>Kiểm tra lấy điểm</span>
          </button>
        </div>
        <span className="field-help">
          {cfg.exam_mode === "official"
            ? "Đã gợi ý giới hạn 1 lượt, mở đáp án sau giờ đóng đề và bật giám sát làm bài. Bạn có thể điều chỉnh từng mục bên dưới."
            : "Học sinh có thể luyện tập tự do và xem đáp án ngay sau khi nộp nếu không đặt giới hạn riêng."}
        </span>
      </div>

      {/* Giao cho lớp */}
      <div className="field">
        <span className="field-label">Giao cho lớp</span>
        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn-sm ${isAllClasses ? "btn-primary" : "btn-secondary"}`}
            aria-pressed={isAllClasses}
            disabled={disabled}
            onClick={() => patch({ target_classes: [] })}
          >
            Tất cả lớp trong khối
          </button>
          {allKnownClasses.map((cls) => {
            const active = cfg.target_classes.includes(cls);
            return (
              <button
                key={cls}
                type="button"
                className={`btn btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => toggleClass(cls)}
              >
                <span>{cls}</span>
                {active ? <XIcon size={13} /> : null}
              </button>
            );
          })}
        </div>
        <div className="row-wrap" style={{ marginTop: "6px" }}>
          <input
            id={`${idPrefix}-extra-classes`}
            type="text"
            className="field-input"
            style={{ maxWidth: "260px" }}
            placeholder="Ví dụ: 12A1, 12A2"
            aria-label="Nhập thêm mã lớp giao đề"
            value={extraClassInput}
            disabled={disabled}
            onChange={(e) => setExtraClassInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddExtraClasses();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={disabled || !extraClassInput.trim()}
            onClick={handleAddExtraClasses}
          >
            Thêm lớp
          </button>
        </div>
        <span className="field-help">
          {isAllClasses
            ? "Đang mở cho tất cả học sinh thuộc khối lớp của đề thi."
            : `Chỉ hiển thị và cho phép làm bài với lớp: ${cfg.target_classes.join(", ")}.`}
        </span>
      </div>

      {/* Khung giờ mở - đóng đề */}
      <div className="split-2">
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-start-at`}>
            Giờ mở đề
          </label>
          <input
            id={`${idPrefix}-start-at`}
            type="datetime-local"
            className="field-input num"
            disabled={disabled}
            value={isoToLocalDateTimeInput(cfg.start_at)}
            onChange={(e) => patch({ start_at: localDateTimeInputToIso(e.target.value) })}
          />
          <span className="field-help">Để trống nếu muốn mở đề ngay sau khi phát hành.</span>
        </div>

        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-end-at`}>
            Giờ đóng đề
          </label>
          <input
            id={`${idPrefix}-end-at`}
            type="datetime-local"
            className="field-input num"
            disabled={disabled}
            aria-invalid={rangeError ? "true" : undefined}
            value={isoToLocalDateTimeInput(cfg.end_at)}
            onChange={(e) => patch({ end_at: localDateTimeInputToIso(e.target.value) })}
          />
          {rangeError ? (
            <div className="field-error" role="alert">
              {rangeError}
            </div>
          ) : (
            <span className="field-help">Để trống nếu không giới hạn thời điểm đóng ca thi.</span>
          )}
        </div>
      </div>

      {/* Số lượt làm bài, Mã PIN phòng thi & Công bố đáp án */}
      <div className="split-2">
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-max-attempts`}>
            Số lượt làm bài tối đa
          </label>
          <input
            id={`${idPrefix}-max-attempts`}
            type="number"
            min={0}
            max={50}
            className="field-input num"
            disabled={disabled}
            value={cfg.max_attempts}
            onChange={(e) =>
              patch({
                max_attempts: Math.max(0, Math.min(50, Math.floor(Number(e.target.value) || 0)))
              })
            }
          />
          <span className="field-help">Nhập 0 để không giới hạn số lượt làm bài.</span>
        </div>

        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-show-answers`}>
            Công bố đáp án
          </label>
          <select
            id={`${idPrefix}-show-answers`}
            className="field-select"
            disabled={disabled}
            value={cfg.show_answers_mode}
            onChange={(e) => patch({ show_answers_mode: e.target.value })}
          >
            <option value="immediately">Ngay sau khi nộp</option>
            <option value="after_close">Sau giờ đóng đề</option>
            <option value="score_only">Chỉ công bố điểm</option>
          </select>
          {cfg.show_answers_mode === "after_close" && !cfg.end_at ? (
            <span className="field-help">
              <ClockIcon size={13} /> Đặt Giờ đóng đề để hệ thống tự mở đáp án sau khi kết thúc ca thi.
            </span>
          ) : null}
        </div>
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${idPrefix}-access-code`}>
          Mã PIN phòng thi
        </label>
        <div className="row-wrap">
          <input
            id={`${idPrefix}-access-code`}
            type="text"
            maxLength={32}
            className="field-input num"
            style={{ maxWidth: "220px" }}
            placeholder="Ví dụ: 2468"
            disabled={disabled}
            value={cfg.access_code}
            onChange={(e) =>
              patch({
                access_code: e.target.value.replace(/\s+/g, ""),
                has_access_code: Boolean(e.target.value.trim())
              })
            }
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={disabled}
            onClick={handleGeneratePin}
          >
            Tạo mã 4 số
          </button>
          {cfg.access_code ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={disabled}
              onClick={handleClearPin}
            >
              Xóa mã
            </button>
          ) : null}
        </div>
        <span className="field-help">
          Mã PIN được lưu tách biệt ở vùng bảo mật máy chủ; học sinh không thể xem mã này qua trình duyệt.
        </span>
      </div>
    </div>
  );
}
