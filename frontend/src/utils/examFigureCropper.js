// Bộ xử lý cắt hình minh họa từ tệp PDF / Ảnh ngay trên trình duyệt
// Dùng pdfjs-dist + HTML5 Canvas (nền trắng rõ nét, cộng lề an toàn để không lẹm ký hiệu trục/đỉnh)

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.js").then((mod) => {
      const pdfjsLib = mod.default || mod;
      if (typeof window !== "undefined" && pdfjsLib.GlobalWorkerOptions) {
        try {
          pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
            "pdfjs-dist/legacy/build/pdf.worker.min.js",
            import.meta.url
          ).toString();
        } catch {
          // ignore worker URL resolution in non-Vite runners
        }
      }
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export function isPdfSourceFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return name.endsWith(".pdf") || type === "application/pdf";
}

export function isImageSourceFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name);
}

export function canCropFromSourceFile(file) {
  return isPdfSourceFile(file) || isImageSourceFile(file);
}

/**
 * Chuẩn hóa và kiểm tra hợp lệ tọa độ figure_box (hệ 0..1000, page 1-based).
 * Trả về null nếu khung quá nhỏ hoặc tọa độ không hợp lệ.
 */
export function normalizeFigureBox(box) {
  if (!box || typeof box !== "object") return null;
  const page = Math.floor(Number(box.page));
  const ymin = Number(box.ymin);
  const xmin = Number(box.xmin);
  const ymax = Number(box.ymax);
  const xmax = Number(box.xmax);

  if (
    !Number.isFinite(page) ||
    page < 1 ||
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null;
  }

  const cYmin = Math.max(0, Math.min(1000, ymin));
  const cXmin = Math.max(0, Math.min(1000, xmin));
  const cYmax = Math.max(0, Math.min(1000, ymax));
  const cXmax = Math.max(0, Math.min(1000, xmax));

  // Bỏ qua khung quá nhỏ (< 1.5% cạnh) hoặc ngược tọa độ
  if (cYmax - cYmin < 15 || cXmax - cXmin < 15) {
    return null;
  }

  return {
    page,
    ymin: cYmin,
    xmin: cXmin,
    ymax: cYmax,
    xmax: cXmax
  };
}

/**
 * Chuyển tọa độ chuẩn hóa 0..1000 sang hình chữ nhật pixel trên canvas,
 * tự cộng lề an toàn (~1.2% chiều rộng/cao) để không lẹm chữ ký hiệu đỉnh hoặc trục tọa độ.
 */
export function computePaddedCropRect(box, imgWidth, imgHeight, padRatio = 0.012) {
  const norm = normalizeFigureBox(box);
  if (!norm || imgWidth <= 0 || imgHeight <= 0) return null;

  const padX = Math.round(imgWidth * padRatio);
  const padY = Math.round(imgHeight * padRatio);

  const sx = Math.max(0, Math.floor((norm.xmin / 1000) * imgWidth) - padX);
  const sy = Math.max(0, Math.floor((norm.ymin / 1000) * imgHeight) - padY);
  const ex = Math.min(imgWidth, Math.ceil((norm.xmax / 1000) * imgWidth) + padX);
  const ey = Math.min(imgHeight, Math.ceil((norm.ymax / 1000) * imgHeight) + padY);

  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);
  return { sx, sy, sw, sh };
}

export function revokePreviewUrl(url) {
  if (
    typeof url === "string" &&
    url.startsWith("blob:") &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function revokeQuestionsPreviewUrls(questions) {
  if (!Array.isArray(questions)) return;
  for (const q of questions) {
    if (q?.localPreviewUrl) {
      revokePreviewUrl(q.localPreviewUrl);
    }
  }
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Không thể tạo ảnh cắt từ trang đề."));
      },
      "image/png",
      0.95
    );
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Không thể đọc ảnh nguồn để cắt hình."));
    img.src = src;
  });
}

async function renderPdfPageToCanvas(pdf, pageNumber, scale = 2.2) {
  const safePage = Math.max(1, Math.min(pdf.numPages, Math.floor(Number(pageNumber) || 1)));
  const page = await pdf.getPage(safePage);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

async function cropCanvasToPng(sourceCanvas, rect) {
  const out = document.createElement("canvas");
  out.width = rect.sw;
  out.height = rect.sh;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(
    sourceCanvas,
    rect.sx,
    rect.sy,
    rect.sw,
    rect.sh,
    0,
    0,
    rect.sw,
    rect.sh
  );
  const blob = await canvasToPngBlob(out);
  const previewUrl = URL.createObjectURL(blob);
  return { blob, previewUrl };
}

/**
 * Tự động cắt hình minh họa từ tệp PDF hoặc Ảnh gốc cho danh sách câu hỏi có `figure_box`.
 * Nhóm các câu theo cùng trang để mỗi trang PDF chỉ render 1 lần ở scale = 2.2.
 */
export async function autoCropFiguresFromFile(sourceFile, questions = []) {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    !sourceFile ||
    !Array.isArray(questions) ||
    questions.length === 0
  ) {
    return questions;
  }

  const pageGroups = new Map();
  questions.forEach((q, idx) => {
    const normBox = normalizeFigureBox(q?.figure_box);
    if (!normBox) return;
    if (!pageGroups.has(normBox.page)) {
      pageGroups.set(normBox.page, []);
    }
    pageGroups.get(normBox.page).push({ idx, box: normBox });
  });

  if (pageGroups.size === 0) return questions;

  const updated = questions.map((q) => ({ ...q }));

  if (isPdfSourceFile(sourceFile)) {
    const pdfjsLib = await loadPdfJs();
    const arrayBuffer = await sourceFile.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      isEvalSupported: false,
      useSystemFonts: true
    }).promise;

    try {
      for (const [pageNum, entries] of pageGroups.entries()) {
        if (pageNum < 1 || pageNum > pdf.numPages) continue;
        const pageCanvas = await renderPdfPageToCanvas(pdf, pageNum, 2.2);
        for (const { idx, box } of entries) {
          const rect = computePaddedCropRect(box, pageCanvas.width, pageCanvas.height, 0.012);
          if (!rect) continue;
          try {
            const { blob, previewUrl } = await cropCanvasToPng(pageCanvas, rect);
            updated[idx].localImageBlob = blob;
            updated[idx].localPreviewUrl = previewUrl;
          } catch {
            // Giữ lại image_note nếu không cắt được câu này
          }
        }
      }
    } finally {
      await pdf.destroy().catch(() => {});
    }
    return updated;
  }

  if (isImageSourceFile(sourceFile)) {
    const srcUrl = URL.createObjectURL(sourceFile);
    try {
      const img = await loadImageElement(srcUrl);
      const imgCanvas = document.createElement("canvas");
      imgCanvas.width = img.naturalWidth || img.width;
      imgCanvas.height = img.naturalHeight || img.height;
      const ctx = imgCanvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, imgCanvas.width, imgCanvas.height);
      ctx.drawImage(img, 0, 0);

      for (const entries of pageGroups.values()) {
        for (const { idx, box } of entries) {
          const rect = computePaddedCropRect(box, imgCanvas.width, imgCanvas.height, 0.012);
          if (!rect) continue;
          try {
            const { blob, previewUrl } = await cropCanvasToPng(imgCanvas, rect);
            updated[idx].localImageBlob = blob;
            updated[idx].localPreviewUrl = previewUrl;
          } catch {
            // ignore individual crop failure
          }
        }
      }
    } finally {
      revokePreviewUrl(srcUrl);
    }
  }

  return updated;
}

/**
 * Đọc nhanh tổng số trang của tệp PDF ngay trên trình duyệt.
 */
export async function getPdfPageCount(sourceFile) {
  if (!isPdfSourceFile(sourceFile)) return 0;
  const pdfjsLib = await loadPdfJs();
  const arrayBuffer = await sourceFile.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    isEvalSupported: false,
    useSystemFonts: true
  }).promise;
  try {
    return pdf.numPages || 0;
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

/**
 * Render một danh sách trang PDF (1-based) sang ảnh JPEG base64 sắc nét
 * để gửi theo từng lô nhỏ lên API AI Vision mà không bị giới hạn dung lượng tệp PDF gốc.
 */
export async function renderPdfPagesToJpegs(
  sourceFile,
  pageNumbers = [],
  { scale = 1.75, quality = 0.88 } = {}
) {
  if (typeof window === "undefined" || typeof document === "undefined" || !isPdfSourceFile(sourceFile)) {
    throw new Error("Không tìm thấy tệp PDF hợp lệ để render trang.");
  }
  const pdfjsLib = await loadPdfJs();
  const arrayBuffer = await sourceFile.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    isEvalSupported: false,
    useSystemFonts: true
  }).promise;

  try {
    const results = [];
    for (const rawNum of pageNumbers) {
      const pageNumber = Math.floor(Number(rawNum));
      if (!Number.isFinite(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) continue;
      const canvas = await renderPdfPageToCanvas(pdf, pageNumber, scale);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      const commaIdx = dataUrl.indexOf(",");
      const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      results.push({
        pageNumber,
        mimeType: "image/jpeg",
        dataBase64
      });
    }
    return results;
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

/**
 * Render một trang PDF (hoặc tệp Ảnh gốc) ra DataURL để hiển thị trong hộp thoại kéo-thả chọn vùng cắt.
 */
export async function renderPdfPageToDataUrl(sourceFile, pageNumber = 1, scale = 1.8) {
  if (typeof window === "undefined" || typeof document === "undefined" || !sourceFile) {
    throw new Error("Không tìm thấy tệp đề gốc để cắt hình.");
  }

  if (isImageSourceFile(sourceFile)) {
    const srcUrl = URL.createObjectURL(sourceFile);
    try {
      const img = await loadImageElement(srcUrl);
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      return {
        dataUrl: canvas.toDataURL("image/png"),
        width: canvas.width,
        height: canvas.height,
        pageNumber: 1,
        totalPages: 1
      };
    } finally {
      revokePreviewUrl(srcUrl);
    }
  }

  if (!isPdfSourceFile(sourceFile)) {
    throw new Error("Chỉ hỗ trợ chọn vùng cắt trực tiếp từ tệp PDF hoặc ảnh đề thi.");
  }

  const pdfjsLib = await loadPdfJs();
  const arrayBuffer = await sourceFile.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    isEvalSupported: false,
    useSystemFonts: true
  }).promise;

  try {
    const safePage = Math.max(1, Math.min(pdf.numPages, Math.floor(Number(pageNumber) || 1)));
    const canvas = await renderPdfPageToCanvas(pdf, safePage, scale);
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
      pageNumber: safePage,
      totalPages: pdf.numPages
    };
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

/**
 * Cắt một vùng tọa độ chuẩn hóa (0..1000) từ DataURL trang đề đã render.
 */
export async function cropRegionFromDataUrl(dataUrl, normalizedRect) {
  if (!dataUrl || !normalizedRect) {
    throw new Error("Chưa chọn vùng hình cần cắt.");
  }
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  const box = {
    page: 1,
    ymin: Number(normalizedRect.ymin) || 0,
    xmin: Number(normalizedRect.xmin) || 0,
    ymax: Number(normalizedRect.ymax) || 0,
    xmax: Number(normalizedRect.xmax) || 0
  };
  const rect = computePaddedCropRect(box, w, h, 0.004);
  if (!rect) {
    throw new Error("Vùng chọn quá nhỏ. Kéo rộng khung bao quanh toàn bộ hình vẽ.");
  }

  const out = document.createElement("canvas");
  out.width = rect.sw;
  out.height = rect.sh;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.sw, rect.sh);

  const blob = await canvasToPngBlob(out);
  const previewUrl = URL.createObjectURL(blob);
  return { blob, previewUrl };
}
