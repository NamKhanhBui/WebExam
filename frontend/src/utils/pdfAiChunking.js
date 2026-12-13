// Bộ tiện ích tách phạm vi trang và gom lô trang PDF cho trình đọc đề AI

/**
 * Phân tích chuỗi phạm vi trang (VD: "1-4", "1, 3, 5-8", "" = tất cả) thành mảng số trang 1-based tăng dần.
 * Ném lỗi rõ ràng bằng tiếng Việt nếu người dùng nhập cú pháp sai hoặc vượt quá tổng số trang.
 */
export function parsePageRangeSpec(rangeSpec, totalPages) {
  const maxPage = Math.max(0, Math.floor(Number(totalPages) || 0));
  if (maxPage === 0) return [];

  const raw = String(rangeSpec ?? "").trim();
  if (!raw || /^(?:all|tất cả|tat ca|\*)$/i.test(raw)) {
    return Array.from({ length: maxPage }, (_, i) => i + 1);
  }

  const parts = raw
    .split(/[,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return Array.from({ length: maxPage }, (_, i) => i + 1);
  }

  const pageSet = new Set();
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      let start = Number(rangeMatch[1]);
      let end = Number(rangeMatch[2]);
      if (start > end) [start, end] = [end, start];
      if (end < 1 || start > maxPage) {
        throw new Error(
          `Phạm vi "${part}" nằm ngoài số trang của tệp (tệp có ${maxPage} trang).`
        );
      }
      const clampedStart = Math.max(1, start);
      const clampedEnd = Math.min(maxPage, end);
      for (let p = clampedStart; p <= clampedEnd; p++) {
        pageSet.add(p);
      }
      continue;
    }

    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > maxPage) {
        throw new Error(`Trang ${p} không tồn tại (tệp chỉ có ${maxPage} trang).`);
      }
      pageSet.add(p);
      continue;
    }

    throw new Error(
      `Phạm vi trang "${part}" không hợp lệ. Nhập dạng "1-4" hoặc "1, 3, 5-8" (hoặc để trống để đọc tất cả).`
    );
  }

  return Array.from(pageSet).sort((a, b) => a - b);
}

/**
 * Chia danh sách số trang thành các lô nhỏ (mặc định 2 trang/lô) để gửi lên API AI
 * mà không vượt giới hạn dung lượng hay cắt bớt câu hỏi.
 */
export function chunkPageNumbers(pages = [], batchSize = 2) {
  const safeSize = Math.max(1, Math.min(4, Math.floor(Number(batchSize) || 2)));
  const clean = Array.isArray(pages) ? pages.filter((p) => Number.isInteger(p) && p >= 1) : [];
  const batches = [];
  for (let i = 0; i < clean.length; i += safeSize) {
    batches.push(clean.slice(i, i + safeSize));
  }
  return batches;
}

/**
 * Định dạng danh sách trang ngắn gọn cho nhãn tiến độ (VD: [1, 2] -> "trang 1–2", [5] -> "trang 5").
 */
export function formatPageRangeLabel(pages = []) {
  if (!Array.isArray(pages) || pages.length === 0) return "";
  const sorted = [...pages].sort((a, b) => a - b);
  const runs = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      runs.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = cur;
      prev = cur;
    }
  }
  runs.push(start === prev ? `${start}` : `${start}–${prev}`);
  return `trang ${runs.join(", ")}`;
}

/**
 * Tính lại thống kê tổng hợp sau khi gộp kết quả từ nhiều lô trang AI.
 */
export function computeImportStats(questions = []) {
  const list = Array.isArray(questions) ? questions : [];
  return {
    total: list.length,
    mc: list.filter((q) => q?.question_type === "multiple_choice").length,
    tf: list.filter((q) => q?.question_type === "true_false").length,
    sa: list.filter((q) => q?.question_type === "short_answer").length,
    detectedAnswers: list.filter((q) => Boolean(q?.answerDetected)).length,
    missingAnswers: list.filter((q) => !q?.answerDetected).length,
    extractedFigures: list.filter((q) =>
      Boolean(q?.localImageBlob || q?.localPreviewUrl || q?.image_url || q?.imageUrl)
    ).length
  };
}
