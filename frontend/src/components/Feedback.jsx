import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import {
  CheckCircleIcon,
  XCircleIcon,
  AlertTriangleIcon,
  InfoIcon,
  XIcon,
  RefreshCwIcon
} from "./Icons";

const FeedbackContext = createContext(null);

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [politeText, setPoliteText] = useState("");
  const [confirmState, setConfirmState] = useState(null);
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (type, message) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      if (type !== "error") {
        setPoliteText(message);
        setTimeout(() => removeToast(id), 4200);
      }
    },
    [removeToast]
  );

  const toast = {
    success: (msg) => pushToast("success", msg),
    error: (msg) => pushToast("error", msg),
    warning: (msg) => pushToast("warning", msg),
    info: (msg) => pushToast("info", msg)
  };

  const confirm = useCallback((options) => {
    triggerRef.current = document.activeElement;
    const normalized =
      typeof options === "string"
        ? { title: "Xác nhận thao tác", description: options }
        : options;

    return new Promise((resolve) => {
      setConfirmState({
        title: normalized.title || "Xác nhận thao tác",
        description: normalized.description || "",
        confirmLabel: normalized.confirmLabel || "Xác nhận",
        cancelLabel: normalized.cancelLabel || "Hủy",
        variant: normalized.variant || "primary",
        resolve
      });
    });
  }, []);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (confirmState) {
      if (!dlg.open) {
        try {
          dlg.showModal();
        } catch {
          dlg.setAttribute("open", "");
        }
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [confirmState]);

  const closeConfirm = (accepted) => {
    if (confirmState?.resolve) {
      confirmState.resolve(accepted);
    }
    setConfirmState(null);
    const prevEl = triggerRef.current;
    if (prevEl && typeof prevEl.focus === "function") {
      setTimeout(() => prevEl.focus(), 0);
    }
  };

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}

      {/* Stable polite live region for screen readers */}
      <div className="sr-only" role="status" aria-live="polite">
        {politeText}
      </div>

      {/* Toast stack */}
      <div className="toast-viewport" aria-label="Thông báo hệ thống">
        {toasts.map((item) => {
          const isError = item.type === "error";
          return (
            <div
              key={item.id}
              className={`toast-card toast-${item.type}`}
              role={isError ? "alert" : undefined}
            >
              <span className="toast-icon">
                {item.type === "success" && <CheckCircleIcon size={18} />}
                {item.type === "error" && <XCircleIcon size={18} />}
                {item.type === "warning" && <AlertTriangleIcon size={18} />}
                {item.type === "info" && <InfoIcon size={18} />}
              </span>
              <span className="toast-message">{item.message}</span>
              <button
                type="button"
                className="btn-icon toast-close"
                onClick={() => removeToast(item.id)}
                aria-label="Đóng thông báo"
              >
                <XIcon size={16} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Native accessible confirmation dialog */}
      <dialog
        ref={dialogRef}
        className="confirm-dialog"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        onCancel={(e) => {
          e.preventDefault();
          closeConfirm(false);
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeConfirm(false);
        }}
      >
        {confirmState ? (
          <div className="confirm-dialog-body">
            <div className="confirm-dialog-header">
              <span
                className={`confirm-dialog-badge ${
                  confirmState.variant === "danger" ? "is-danger" : "is-primary"
                }`}
              >
                {confirmState.variant === "danger" ? (
                  <AlertTriangleIcon size={20} />
                ) : (
                  <InfoIcon size={20} />
                )}
              </span>
              <div>
                <h3 id="confirm-dialog-title" className="confirm-dialog-title">
                  {confirmState.title}
                </h3>
                {confirmState.description ? (
                  <p id="confirm-dialog-desc" className="confirm-dialog-desc">
                    {confirmState.description}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="confirm-dialog-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => closeConfirm(false)}
              >
                {confirmState.cancelLabel}
              </button>
              <button
                type="button"
                className={`btn ${
                  confirmState.variant === "danger" ? "btn-danger" : "btn-primary"
                }`}
                onClick={() => closeConfirm(true)}
                autoFocus
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const ctx = useContext(FeedbackContext);
  if (ctx) return ctx;
  return {
    toast: {
      success: (m) => window.alert(m),
      error: (m) => window.alert(m),
      warning: (m) => window.alert(m),
      info: (m) => window.alert(m)
    },
    confirm: async (opts) =>
      window.confirm(typeof opts === "string" ? opts : opts?.description || opts?.title)
  };
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="state-box" role="status">
      {icon ? <div className="state-icon">{icon}</div> : null}
      <h3 className="state-title">{title}</h3>
      {description ? <p className="state-desc">{description}</p> : null}
      {action ? <div className="state-action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = "Không thể tải dữ liệu", message, onRetry }) {
  return (
    <div className="state-box state-box-error" role="alert">
      <div className="state-icon is-error">
        <AlertTriangleIcon size={24} />
      </div>
      <h3 className="state-title">{title}</h3>
      {message ? <p className="state-desc">{message}</p> : null}
      {onRetry ? (
        <div className="state-action">
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <RefreshCwIcon size={16} />
            <span>Thử lại</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function CardGridSkeleton({ count = 6 }) {
  return (
    <div className="exam-grid" role="status" aria-busy="true" aria-label="Đang tải danh sách">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="surface-card skeleton-card">
          <div className="skeleton-line w-35 h-22" />
          <div className="skeleton-line w-85 h-20" />
          <div className="skeleton-line w-50 h-14" />
          <div className="skeleton-line w-100 h-38 mt-auto" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 4, cols = 4 }) {
  return (
    <div className="surface-card table-wrapper" role="status" aria-busy="true" aria-label="Đang tải bảng dữ liệu">
      <div className="skeleton-table">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="skeleton-table-row">
            {Array.from({ length: cols }).map((__, c) => (
              <div
                key={c}
                className={`skeleton-line h-16 ${c === 0 ? "skeleton-cell-lead" : ""}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
