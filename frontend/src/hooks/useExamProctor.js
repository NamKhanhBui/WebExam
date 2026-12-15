import { useState, useEffect, useRef, useCallback } from "react";

export const VIOLATION_LABELS = {
  tab_switch: "Chuyển tab / ẩn cửa sổ thi",
  window_blur: "Rời khỏi cửa sổ làm bài",
  fullscreen_exit: "Thoát chế độ toàn màn hình",
  copy_paste: "Sao chép / dán nội dung",
  context_menu: "Mở menu chuột phải",
  devtools_open: "Mở công cụ kiểm tra (DevTools)"
};

const BURST_COOLDOWN_MS = 1500;
const DEVTOOLS_POLL_MS = 2500;
const DEVTOOLS_REPEAT_COOLDOWN_MS = 10000;

export function supportsFullscreen() {
  return Boolean(
    typeof document !== "undefined" &&
      document.fullscreenEnabled &&
      document.documentElement &&
      typeof document.documentElement.requestFullscreen === "function"
  );
}

export async function safeEnterFullscreen() {
  if (!supportsFullscreen()) return false;
  if (document.fullscreenElement) return true;
  try {
    await document.documentElement.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

export async function safeExitFullscreen() {
  if (typeof document !== "undefined" && document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      // ignore exit errors
    }
  }
}

export function useExamProctor({
  enabled,
  started,
  isSubmitting,
  maxViolations = 3,
  initialViolations = [],
  onViolationRecorded,
  onForceSubmit
}) {
  const [violations, setViolations] = useState(initialViolations);
  const [activeWarning, setActiveWarning] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(
    typeof document !== "undefined" ? Boolean(document.fullscreenElement) : false
  );

  const violationsRef = useRef(violations);
  const lastViolationAtRef = useRef(0);
  const lastDevtoolsAtRef = useRef(0);
  const suppressUntilRef = useRef(0);
  const enteredFullscreenRef = useRef(false);
  const autoSubmittedRef = useRef(false);

  useEffect(() => {
    violationsRef.current = violations;
  }, [violations]);

  // Đồng bộ lịch sử vi phạm khôi phục từ bản nháp
  useEffect(() => {
    if (Array.isArray(initialViolations) && initialViolations.length > 0) {
      setViolations((prev) =>
        initialViolations.length > prev.length ? initialViolations : prev
      );
    }
  }, [initialViolations]);

  const suppressBriefly = useCallback((ms = 1800) => {
    suppressUntilRef.current = Math.max(suppressUntilRef.current, Date.now() + ms);
  }, []);

  const requestFullscreenNow = useCallback(async () => {
    suppressBriefly(2000);
    const ok = await safeEnterFullscreen();
    if (ok) {
      enteredFullscreenRef.current = true;
      setIsFullscreen(true);
    }
    return ok;
  }, [suppressBriefly]);

  const recordViolation = useCallback(
    (type, detail) => {
      if (!enabled || !started || isSubmitting || autoSubmittedRef.current) return;
      const now = Date.now();
      if (now < suppressUntilRef.current) return;
      if (now - lastViolationAtRef.current < BURST_COOLDOWN_MS) return;

      lastViolationAtRef.current = now;
      const entry = {
        type,
        label: VIOLATION_LABELS[type] || "Vi phạm quy chế phòng thi",
        detail: detail || VIOLATION_LABELS[type] || "",
        timestamp: new Date(now).toISOString()
      };

      const next = [...violationsRef.current, entry];
      violationsRef.current = next;
      setViolations(next);

      if (typeof onViolationRecorded === "function") {
        onViolationRecorded(next, entry);
      }

      const limit = Math.min(3, Math.max(1, Number(maxViolations) || 3));
      if (next.length >= limit) {
        autoSubmittedRef.current = true;
        setActiveWarning({
          ...entry,
          count: next.length,
          maxViolations: limit,
          exceeded: true
        });
        if (typeof onForceSubmit === "function") {
          onForceSubmit(next, entry);
        }
      } else {
        setActiveWarning({
          ...entry,
          count: next.length,
          maxViolations: limit,
          exceeded: false
        });
      }
    },
    [enabled, started, isSubmitting, maxViolations, onViolationRecorded, onForceSubmit]
  );

  // Theo dõi các sự kiện trình duyệt khi chế độ giám sát đang hoạt động
  useEffect(() => {
    if (!enabled || !started || isSubmitting) return undefined;

    const onVisibilityChange = () => {
      if (document.hidden) {
        recordViolation("tab_switch", "Học sinh đã chuyển sang tab hoặc ứng dụng khác.");
      }
    };

    const onWindowBlur = () => {
      // Nếu tab đã ẩn thì visibilitychange đã xử lý
      if (document.hidden) return;
      recordViolation("window_blur", "Cửa sổ trình duyệt làm bài bị mất tiêu điểm.");
    };

    const onFullscreenChange = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fsActive);
      if (fsActive) {
        enteredFullscreenRef.current = true;
        return;
      }
      if (enteredFullscreenRef.current) {
        recordViolation("fullscreen_exit", "Học sinh đã thoát chế độ toàn màn hình.");
      }
    };

    const onCopyCutPaste = (e) => {
      e.preventDefault();
      recordViolation(
        "copy_paste",
        `Hệ thống chặn thao tác ${e.type === "paste" ? "dán" : "sao chép/cắt"} trong phòng thi.`
      );
    };

    const onContextMenu = (e) => {
      e.preventDefault();
      recordViolation("context_menu", "Hệ thống chặn mở menu chuột phải trong phòng thi.");
    };

    const onKeyDown = (e) => {
      const key = (e.key || "").toLowerCase();
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;
      const isDevToolsShortcut =
        e.key === "F12" ||
        (isCtrlOrMeta && e.shiftKey && (key === "i" || key === "j" || key === "c")) ||
        (isCtrlOrMeta && key === "u");

      if (isDevToolsShortcut) {
        e.preventDefault();
        recordViolation("devtools_open", "Phát hiện phím tắt mở DevTools / xem mã nguồn.");
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("copy", onCopyCutPaste);
    document.addEventListener("cut", onCopyCutPaste);
    document.addEventListener("paste", onCopyCutPaste);
    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown);

    // Heuristic phát hiện mở DevTools gắn liền cửa sổ trên máy tính
    const isDesktop =
      typeof window !== "undefined" &&
      window.innerWidth >= 768 &&
      (!window.matchMedia || !window.matchMedia("(pointer: coarse)").matches);

    let devtoolsTimer = null;
    if (isDesktop) {
      devtoolsTimer = window.setInterval(() => {
        if (document.hidden || autoSubmittedRef.current) return;
        const widthGap = Math.abs(window.outerWidth - window.innerWidth);
        const heightGap = Math.abs(window.outerHeight - window.innerHeight);
        if (widthGap > 180 || heightGap > 180) {
          const now = Date.now();
          if (now - lastDevtoolsAtRef.current >= DEVTOOLS_REPEAT_COOLDOWN_MS) {
            lastDevtoolsAtRef.current = now;
            recordViolation("devtools_open", "Phát hiện kích thước khung trình duyệt bất thường (DevTools).");
          }
        }
      }, DEVTOOLS_POLL_MS);
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("copy", onCopyCutPaste);
      document.removeEventListener("cut", onCopyCutPaste);
      document.removeEventListener("paste", onCopyCutPaste);
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
      if (devtoolsTimer) window.clearInterval(devtoolsTimer);
    };
  }, [enabled, started, isSubmitting, recordViolation]);

  const dismissWarning = useCallback(async () => {
    setActiveWarning(null);
    if (enabled && started && !isSubmitting && supportsFullscreen() && !document.fullscreenElement) {
      await requestFullscreenNow();
    }
  }, [enabled, started, isSubmitting, requestFullscreenNow]);

  return {
    violations,
    violationCount: violations.length,
    activeWarning,
    isFullscreen,
    requestFullscreenNow,
    dismissWarning,
    suppressBriefly
  };
}
