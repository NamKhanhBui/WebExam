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

const DOCX_WEB_IMAGE_MIMES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml"
};

let jszipPromise = null;

async function loadJsZip() {
  if (!jszipPromise) {
    jszipPromise = import("jszip").then((mod) => mod.default || mod);
  }
  return jszipPromise;
}

export function isDocxSourceFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return (
    name.endsWith(".docx") ||
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

export function getDocxImageMime(path) {
  const extMatch = String(path || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return extMatch ? DOCX_WEB_IMAGE_MIMES[extMatch[1]] || "" : "";
}

export function listDocxImagePathsFromZip(zip) {
  if (!zip?.files) return [];
  return Object.keys(zip.files)
    .filter((name) => {
      const entry = zip.files[name];
      if (!entry || entry.dir) return false;
      return /^word\/media\//i.test(name) && Boolean(getDocxImageMime(name));
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

export function canCropFromSourceFile(file) {
  return isPdfSourceFile(file) || isImageSourceFile(file) || isDocxSourceFile(file);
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
    if (/^https?:\/\//i.test(String(src || ""))) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Không thể đọc ảnh nguồn để cắt hình."));
    img.src = src;
  });
}

function drawImageToWhiteDataUrl(img, mimeType = "") {
  const rawW = img.naturalWidth || img.width || 0;
  const rawH = img.naturalHeight || img.height || 0;
  const isSvg = mimeType === "image/svg+xml";
  const width = rawW > 0 ? rawW : isSvg ? 800 : 0;
  const height = rawH > 0 ? rawH : isSvg ? 600 : 0;
  if (width <= 0 || height <= 0) {
    throw new Error("Không thể đọc kích thước ảnh để cắt hình.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return {
    dataUrl: canvas.toDataURL("image/png"),
    width: canvas.width,
    height: canvas.height
  };
}

/**
 * Đọc danh sách ảnh tương thích web (`word/media/*`) bên trong tệp Word (.docx).
 */
export async function loadDocxCropArchive(sourceFile) {
  if (!isDocxSourceFile(sourceFile)) {
    throw new Error("Không tìm thấy tệp Word (.docx) hợp lệ để đọc hình.");
  }
  const JSZip = await loadJsZip();
  const arrayBuffer = await sourceFile.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);
  const paths = listDocxImagePathsFromZip(zip);
  return { zip, paths };
}

/**
 * Render một ảnh trong tệp Word (.docx) theo chỉ số trang (1-based) sang PNG DataURL.
 */
export async function renderDocxMediaToDataUrl(archive, pageNumber = 1) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Không hỗ trợ xử lý ảnh ngoài trình duyệt.");
  }
  const paths = archive?.paths || [];
  if (!archive?.zip || paths.length === 0) {
    throw new Error(
      "Tệp Word này không chứa ảnh raster tương thích web (PNG/JPG/WEBP/SVG). Bạn có thể cắt trực tiếp từ ảnh hiện tại hoặc dán/chọn ảnh mới."
    );
  }
  const safePage = Math.max(1, Math.min(paths.length, Math.floor(Number(pageNumber) || 1)));
  const mediaPath = paths[safePage - 1];
  const entry = archive.zip.file(mediaPath);
  if (!entry) {
    throw new Error("Không tìm thấy ảnh này trong tệp Word.");
  }
  const mimeType = getDocxImageMime(mediaPath) || "image/png";
  const bytes = await entry.async("uint8array");
  const blob = new Blob([bytes], { type: mimeType });
  const srcUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(srcUrl);
    const { dataUrl, width, height } = drawImageToWhiteDataUrl(img, mimeType);
    const parts = mediaPath.split("/");
    return {
      dataUrl,
      width,
      height,
      pageNumber: safePage,
      totalPages: paths.length,
      mediaPath,
      mediaName: parts[parts.length - 1] || mediaPath
    };
  } finally {
    revokePreviewUrl(srcUrl);
  }
}

/**
 * Render một URL ảnh bất kỳ (local blob, data URL hoặc URL có CORS) sang PNG DataURL để cắt vùng.
 */
export async function renderImageUrlToDataUrl(imageUrl) {
  if (typeof window === "undefined" || typeof document === "undefined" || !imageUrl) {
    throw new Error("Không tìm thấy ảnh hiện tại để cắt lại vùng ảnh.");
  }
  const img = await loadImageElement(imageUrl);
  try {
    const { dataUrl, width, height } = drawImageToWhiteDataUrl(img);
    return {
      dataUrl,
      width,
      height,
      pageNumber: 1,
      totalPages: 1
    };
  } catch {
    throw new Error("Không thể cắt trực tiếp ảnh từ liên kết ngoài do giới hạn bảo mật trình duyệt. Hãy tải ảnh về rồi chọn lại.");
  }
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

/**
 * Phân tích các dải mực theo chiều dọc để loại bỏ dòng chữ đề bài bị dính ở mép trên/dưới
 * khi AI trả khung figure_box hơi rộng (VD: dính dòng "Cho hàm số y = f(x)..." hoặc "Giá trị cực đại...").
 * Giữ nguyên toàn bộ hình vẽ / bảng biến thiên chính và các nhãn ngắn căn giữa (VD: "130 cm", "a)").
 */
export function computeCleanCropBoundsFromRowStats(rowStats = [], width = 0, height = 0) {
  if (!Array.isArray(rowStats) || rowStats.length === 0 || width <= 0 || height <= 0) {
    return null;
  }

  const inkThreshold = Math.max(2, Math.round(width * 0.002));
  const minBandGap = Math.max(4, Math.round(height * 0.015));

  const rawBands = [];
  let current = null;

  for (let y = 0; y < rowStats.length; y++) {
    const row = rowStats[y];
    const hasInk = row && row.count >= inkThreshold;
    if (hasInk) {
      if (!current) {
        current = {
          top: y,
          bottom: y,
          minX: row.minX,
          maxX: row.maxX,
          totalInk: row.count
        };
      } else {
        current.bottom = y;
        if (row.minX < current.minX) current.minX = row.minX;
        if (row.maxX > current.maxX) current.maxX = row.maxX;
        current.totalInk += row.count;
      }
    } else if (current) {
      rawBands.push(current);
      current = null;
    }
  }
  if (current) rawBands.push(current);
  if (rawBands.length === 0) return null;

  // Gộp các dải cách nhau quá sát (< minBandGap) thành một khối liền
  const bands = [rawBands[0]];
  for (let i = 1; i < rawBands.length; i++) {
    const prev = bands[bands.length - 1];
    const next = rawBands[i];
    if (next.top - prev.bottom - 1 < minBandGap) {
      prev.bottom = next.bottom;
      prev.minX = Math.min(prev.minX, next.minX);
      prev.maxX = Math.max(prev.maxX, next.maxX);
      prev.totalInk += next.totalInk;
    } else {
      bands.push(next);
    }
  }

  // Tìm khối hình vẽ / bảng biến thiên chính (chiều cao lớn nhất)
  let mainIdx = 0;
  for (let i = 1; i < bands.length; i++) {
    const hCur = bands[i].bottom - bands[i].top + 1;
    const hMain = bands[mainIdx].bottom - bands[mainIdx].top + 1;
    if (hCur > hMain || (hCur === hMain && bands[i].totalInk > bands[mainIdx].totalInk)) {
      mainIdx = i;
    }
  }
  const mainBand = bands[mainIdx];
  const mainHeight = mainBand.bottom - mainBand.top + 1;
  const minTextGap = Math.max(5, Math.round(height * 0.018));

  const isLeakedEdgeTextBand = (band, gap, isClippedAtEdge) => {
    const bHeight = band.bottom - band.top + 1;
    if (isClippedAtEdge && bHeight <= mainHeight * 0.45) {
      return true;
    }
    const spanWidth = band.maxX - band.minX + 1;
    const startsNearLeft = band.minX <= width * 0.16;
    const isLineHeight = bHeight <= mainHeight * 0.34;
    if (isLineHeight && gap >= minTextGap && startsNearLeft && spanWidth >= width * 0.25) {
      return true;
    }
    return false;
  };

  let startIdx = 0;
  while (startIdx < mainIdx) {
    const band = bands[startIdx];
    const gap = bands[startIdx + 1].top - band.bottom - 1;
    if (isLeakedEdgeTextBand(band, gap, band.top <= 2)) {
      startIdx++;
    } else {
      break;
    }
  }

  let endIdx = bands.length - 1;
  while (endIdx > mainIdx) {
    const band = bands[endIdx];
    const gap = band.top - bands[endIdx - 1].bottom - 1;
    if (isLeakedEdgeTextBand(band, gap, band.bottom >= height - 3)) {
      endIdx--;
    } else {
      break;
    }
  }

  let cleanTop = height;
  let cleanBottom = 0;
  let cleanLeft = width;
  let cleanRight = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    const b = bands[i];
    if (b.top < cleanTop) cleanTop = b.top;
    if (b.bottom > cleanBottom) cleanBottom = b.bottom;
    if (b.minX < cleanLeft) cleanLeft = b.minX;
    if (b.maxX > cleanRight) cleanRight = b.maxX;
  }

  const pad = Math.max(6, Math.round(Math.min(width, height) * 0.018));
  const sx = Math.max(0, cleanLeft - pad);
  const sy = Math.max(0, cleanTop - pad);
  const ex = Math.min(width, cleanRight + 1 + pad);
  const ey = Math.min(height, cleanBottom + 1 + pad);
  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);

  return { sx, sy, sw, sh };
}

function trimLeakedEdgeTextFromCanvas(canvas) {
  const { width, height } = canvas;
  if (width < 24 || height < 24) return canvas;
  const ctx = canvas.getContext("2d");
  const { data } = ctx.getImageData(0, 0, width, height);

  const rowStats = new Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    let minX = width;
    let maxX = -1;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Điểm ảnh tối (chữ, nét kẻ, đường cong) trên nền trắng/xám nhạt của trang scan
      if (r < 220 || g < 220 || b < 220) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    rowStats[y] = { count, minX, maxX };
  }

  const cleanRect = computeCleanCropBoundsFromRowStats(rowStats, width, height);
  if (!cleanRect) return canvas;
  if (cleanRect.sw < 20 || cleanRect.sh < 20) return canvas;

  const trimmed = document.createElement("canvas");
  trimmed.width = cleanRect.sw;
  trimmed.height = cleanRect.sh;
  const tCtx = trimmed.getContext("2d");
  tCtx.fillStyle = "#ffffff";
  tCtx.fillRect(0, 0, trimmed.width, trimmed.height);
  tCtx.drawImage(
    canvas,
    cleanRect.sx,
    cleanRect.sy,
    cleanRect.sw,
    cleanRect.sh,
    0,
    0,
    cleanRect.sw,
    cleanRect.sh
  );
  return trimmed;
}

async function cropCanvasToPng(sourceCanvas, rect, { trimEdgeText = false } = {}) {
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
  const finalCanvas = trimEdgeText ? trimLeakedEdgeTextFromCanvas(out) : out;
  const blob = await canvasToPngBlob(finalCanvas);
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
          const rect = computePaddedCropRect(box, pageCanvas.width, pageCanvas.height, 0.005);
          if (!rect) continue;
          try {
            const { blob, previewUrl } = await cropCanvasToPng(pageCanvas, rect, {
              trimEdgeText: true
            });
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
          const rect = computePaddedCropRect(box, imgCanvas.width, imgCanvas.height, 0.005);
          if (!rect) continue;
          try {
            const { blob, previewUrl } = await cropCanvasToPng(imgCanvas, rect, {
              trimEdgeText: true
            });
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
