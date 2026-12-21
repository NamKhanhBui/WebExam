import React, { useState, useEffect, useRef } from "react";
import {
  isDocxSourceFile,
  loadDocxCropArchive,
  renderDocxMediaToDataUrl,
  renderImageUrlToDataUrl,
  renderPdfPageToDataUrl,
  cropRegionFromDataUrl
} from "../utils/examFigureCropper";
import {
  XIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CheckCircleIcon
} from "./Icons";

export function FigureRegionCropModal({
  open,
  sourceFile,
  initialPage = 1,
  initialMediaPath = "",
  fallbackImageSrc = "",
  preferFallbackImage = false,
  questionNumber = 1,
  onCropped,
  onClose
}) {
  const isDocx = isDocxSourceFile(sourceFile);
  const hasFallbackImage = Boolean(fallbackImageSrc);
  const [sourceMode, setSourceMode] = useState(isDocx ? "docx" : sourceFile ? "pdf" : "current");
  const [docxCount, setDocxCount] = useState(0);
  const [docxReady, setDocxReady] = useState(false);
  const docxArchiveRef = useRef({ file: null, archive: null });
  const [pageNum, setPageNum] = useState(Math.max(1, Number(initialPage) || 1));
  const [totalPages, setTotalPages] = useState(1);
  const [pageData, setPageData] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [cropping, setCropping] = useState(false);

  // Vùng kéo chọn theo tọa độ chuẩn hóa 0..1000
  const [dragStart, setDragStart] = useState(null);
  const [selection, setSelection] = useState(null);
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const dragStartRef = useRef(null);
  const selectionRef = useRef(null);

  const resetSelection = () => {
    setSelection(null);
    setDragStart(null);
    dragStartRef.current = null;
    selectionRef.current = null;
  };

  useEffect(() => {
    if (!open) return undefined;
    resetSelection();
    setLoadError("");
    setPageData(null);

    if (!isDocx) {
      docxArchiveRef.current = { file: null, archive: null };
      setDocxCount(0);
      setDocxReady(true);
      setPageNum(Math.max(1, Number(initialPage) || 1));
      setSourceMode(sourceFile ? "pdf" : "current");
      return undefined;
    }

    let active = true;
    setDocxReady(false);
    setLoadingPage(true);

    const ensureArchive = async () => {
      if (docxArchiveRef.current.file === sourceFile && docxArchiveRef.current.archive) {
        return docxArchiveRef.current.archive;
      }
      const archive = await loadDocxCropArchive(sourceFile);
      docxArchiveRef.current = { file: sourceFile, archive };
      return archive;
    };

    ensureArchive()
      .then((archive) => {
        if (!active) return;
        const paths = archive?.paths || [];
        setDocxCount(paths.length);
        setTotalPages(Math.max(1, paths.length));

        const targetLower = String(initialMediaPath || "").toLowerCase();
        const matchIdx = targetLower
          ? paths.findIndex((p) => String(p).toLowerCase() === targetLower)
          : -1;

        if (preferFallbackImage && hasFallbackImage) {
          setSourceMode("current");
          setPageNum(1);
        } else if (matchIdx >= 0) {
          setSourceMode("docx");
          setPageNum(matchIdx + 1);
        } else if (hasFallbackImage) {
          setSourceMode("current");
          setPageNum(1);
        } else if (paths.length > 0) {
          setSourceMode("docx");
          setPageNum(1);
        } else {
          setSourceMode("docx");
          setPageNum(1);
          setLoadingPage(false);
          setLoadError(
            "Tệp Word này không chứa ảnh tương thích web (PNG/JPG/WEBP/SVG). Chọn hoặc dán ảnh thay thế để cắt vùng hình."
          );
        }
        setDocxReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setDocxCount(0);
        setDocxReady(true);
        if (hasFallbackImage) {
          setSourceMode("current");
          setPageNum(1);
        } else {
          setLoadingPage(false);
          setLoadError(
            err?.message || "Không thể đọc danh sách ảnh từ tệp Word. Thử chọn ảnh thay thế."
          );
        }
      });

    return () => {
      active = false;
    };
  }, [open, sourceFile, isDocx, initialPage, initialMediaPath, hasFallbackImage, preferFallbackImage]);

  useEffect(() => {
    if (!open) return undefined;
    if (isDocx && !docxReady) return undefined;

    let active = true;
    resetSelection();
    setLoadingPage(true);
    setLoadError("");

    const loadCurrentView = async () => {
      if (sourceMode === "current") {
        if (!hasFallbackImage) {
          throw new Error("Không tìm thấy ảnh hiện tại để cắt lại vùng ảnh.");
        }
        return renderImageUrlToDataUrl(fallbackImageSrc);
      }
      if (sourceMode === "docx") {
        const archive = docxArchiveRef.current.archive;
        if (!archive || (archive.paths || []).length === 0) {
          throw new Error(
            "Tệp Word này không chứa ảnh tương thích web (PNG/JPG/WEBP/SVG). Bạn có thể dán hoặc chọn ảnh mới."
          );
        }
        return renderDocxMediaToDataUrl(archive, pageNum);
      }
      if (!sourceFile) {
        throw new Error("Không tìm thấy tệp đề gốc để cắt hình.");
      }
      return renderPdfPageToDataUrl(sourceFile, pageNum, 1.8);
    };

    loadCurrentView()
      .then((res) => {
        if (!active) return;
        setPageData(res);
        setTotalPages(res.totalPages || 1);
        if (res.pageNumber && res.pageNumber !== pageNum && sourceMode !== "current") {
          setPageNum(res.pageNumber);
        }
      })
      .catch((err) => {
        if (!active) return;
        setPageData(null);
        setLoadError(
          err?.message || "Không thể hiển thị ảnh nguồn. Thử chọn tệp ảnh thay thế."
        );
      })
      .finally(() => {
        if (active) setLoadingPage(false);
      });

    return () => {
      active = false;
    };
  }, [open, sourceFile, sourceMode, isDocx, docxReady, pageNum, fallbackImageSrc, hasFallbackImage]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !cropping) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, cropping, onClose]);

  if (!open) return null;

  const getNormalizedPoint = (e) => {
    // Luôn đo theo kích thước thực của ảnh trang đề (tránh sai lệch chiều cao khi cuộn trong flex container)
    const el = imgRef.current || stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000));
    const y = Math.max(0, Math.min(1000, ((e.clientY - rect.top) / rect.height) * 1000));
    return { x, y };
  };

  const handlePointerDown = (e) => {
    if (loadingPage || cropping || !pageData) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Bỏ qua nếu trình duyệt không hỗ trợ capture với pointer này
    }
    const initSel = { xmin: pt.x, ymin: pt.y, xmax: pt.x, ymax: pt.y };
    dragStartRef.current = pt;
    selectionRef.current = initSel;
    setDragStart(pt);
    setSelection(initSel);
  };

  const handlePointerMove = (e) => {
    const start = dragStartRef.current || dragStart;
    if (!start) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    const nextSel = {
      xmin: Math.min(start.x, pt.x),
      ymin: Math.min(start.y, pt.y),
      xmax: Math.max(start.x, pt.x),
      ymax: Math.max(start.y, pt.y)
    };
    selectionRef.current = nextSel;
    setSelection(nextSel);
  };

  const handlePointerUp = (e) => {
    if (!dragStartRef.current && !dragStart) return;
    try {
      if (e?.pointerId !== undefined) {
        e.currentTarget?.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragStartRef.current = null;
    setDragStart(null);
    const curSel = selectionRef.current || selection;
    if (curSel && (curSel.xmax - curSel.xmin < 15 || curSel.ymax - curSel.ymin < 15)) {
      selectionRef.current = null;
      setSelection(null);
    }
  };

  const hasValidSelection =
    Boolean(selection) &&
    selection.xmax - selection.xmin >= 15 &&
    selection.ymax - selection.ymin >= 15;

  const handleConfirmCrop = async () => {
    if (!pageData?.dataUrl || !hasValidSelection || cropping) return;
    setCropping(true);
    setLoadError("");
    try {
      const { blob, previewUrl } = await cropRegionFromDataUrl(pageData.dataUrl, selection);
      onCropped({
        blob,
        previewUrl,
        figureBox: {
          page: sourceMode === "pdf" ? pageNum : 1,
          mediaPath: sourceMode === "docx" ? pageData?.mediaPath || null : null,
          ymin: Math.round(selection.ymin),
          xmin: Math.round(selection.xmin),
          ymax: Math.round(selection.ymax),
          xmax: Math.round(selection.xmax)
        }
      });
    } catch (err) {
      setLoadError(err?.message || "Không thể cắt vùng ảnh vừa chọn. Kéo lại khung rộng hơn.");
    } finally {
      setCropping(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="figure-crop-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !cropping) onClose();
      }}
    >
      <div className="modal-panel" style={{ maxWidth: "920px" }}>
        <div className="modal-head">
          <div>
            <h2 id="figure-crop-modal-title">
              {sourceMode === "docx"
                ? `Chọn vùng hình từ tệp Word — Câu ${questionNumber}`
                : sourceMode === "current"
                  ? `Cắt lại vùng ảnh — Câu ${questionNumber}`
                  : `Chọn vùng hình từ trang đề — Câu ${questionNumber}`}
            </h2>
            <p className="page-sub">
              Kéo chuột khoanh vùng hình vẽ, đồ thị hoặc sơ đồ cần gắn vào câu hỏi rồi bấm Cắt và gắn vào câu hỏi.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            disabled={cropping}
            onClick={onClose}
            aria-label="Đóng hộp thoại cắt hình"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="modal-scroll stack-md">
          {isDocx && hasFallbackImage && docxCount > 0 ? (
            <div className="well auth-row">
              <span className="field-label">Nguồn ảnh để cắt</span>
              <div className="row-wrap">
                <button
                  type="button"
                  className={`btn btn-sm ${sourceMode === "current" ? "btn-primary" : "btn-secondary"}`}
                  disabled={cropping}
                  onClick={() => setSourceMode("current")}
                >
                  Ảnh hiện tại
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${sourceMode === "docx" ? "btn-primary" : "btn-secondary"}`}
                  disabled={cropping}
                  onClick={() => setSourceMode("docx")}
                >
                  Hình trong tệp Word ({docxCount})
                </button>
              </div>
            </div>
          ) : null}

          {sourceMode !== "current" && (totalPages > 1 || (sourceMode === "docx" && pageData?.mediaName)) ? (
            <div className="well auth-row">
              <span className="field-label">
                {sourceMode === "docx" ? "Hình trong tệp Word" : "Trang đề gốc"}
              </span>
              <div className="row-wrap">
                {sourceMode === "docx" && pageData?.mediaName ? (
                  <span className="tag">{pageData.mediaName}</span>
                ) : null}
                {totalPages > 1 ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loadingPage || cropping || pageNum <= 1}
                      onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeftIcon size={15} />
                      <span>{sourceMode === "docx" ? "Hình trước" : "Trang trước"}</span>
                    </button>
                    <span className="tag num">
                      {sourceMode === "docx"
                        ? `Hình ${pageNum} / ${totalPages}`
                        : `Trang ${pageNum} / ${totalPages}`}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loadingPage || cropping || pageNum >= totalPages}
                      onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                    >
                      <span>{sourceMode === "docx" ? "Hình sau" : "Trang sau"}</span>
                      <ChevronRightIcon size={15} />
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {loadError ? (
            <div className="field-error" role="alert">
              {loadError}
            </div>
          ) : null}

          <div
            className="surface-card"
            style={{
              padding: "12px",
              maxHeight: "62vh",
              overflow: "auto",
              background: "var(--color-paper-2, #f1f5f9)",
              display: "flex",
              justifyContent: "center",
              alignItems: "flex-start"
            }}
          >
            {loadingPage ? (
              <div className="stack-sm" style={{ padding: "48px 16px", textAlign: "center" }}>
                <span className="page-sub">
                  {sourceMode === "docx"
                    ? `Đang tải hình ${pageNum} từ tệp Word…`
                    : sourceMode === "current"
                      ? "Đang tải ảnh hiện tại…"
                      : `Đang hiển thị trang ${pageNum}…`}
                </span>
              </div>
            ) : pageData?.dataUrl ? (
              <div
                ref={stageRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{
                  position: "relative",
                  display: "inline-block",
                  flexShrink: 0,
                  overflow: "hidden",
                  borderRadius: "4px",
                  cursor: "crosshair",
                  userSelect: "none",
                  touchAction: "none",
                  maxWidth: "100%",
                  boxShadow: "0 1px 4px rgba(15, 23, 42, 0.14)"
                }}
              >
                <img
                  ref={imgRef}
                  src={pageData.dataUrl}
                  alt={
                    sourceMode === "docx"
                      ? `Hình ${pageNum} trong tệp Word`
                      : sourceMode === "current"
                        ? `Ảnh minh họa hiện tại của Câu ${questionNumber}`
                        : `Trang ${pageNum} của đề gốc`
                  }
                  draggable={false}
                  style={{
                    display: "block",
                    maxWidth: "100%",
                    height: "auto",
                    pointerEvents: "none"
                  }}
                />
                {selection ? (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: `${selection.xmin / 10}%`,
                      top: `${selection.ymin / 10}%`,
                      width: `${(selection.xmax - selection.xmin) / 10}%`,
                      height: `${(selection.ymax - selection.ymin) / 10}%`,
                      border: "2px solid var(--color-accent, #2563eb)",
                      background: "rgba(37, 99, 235, 0.16)",
                      boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.28)",
                      pointerEvents: "none"
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="modal-head">
          <span className="page-sub">
            {hasValidSelection
              ? "Đã khoanh vùng hình. Bấm Cắt và gắn vào câu hỏi để hoàn tất."
              : "Kéo chuột trên trang đề để khoanh vùng hình cần cắt."}
          </span>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={cropping}
              onClick={onClose}
            >
              Hủy
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!hasValidSelection || cropping || loadingPage}
              onClick={handleConfirmCrop}
            >
              <CheckCircleIcon size={16} />
              <span>{cropping ? "Đang cắt hình…" : "Cắt và gắn vào câu hỏi"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
