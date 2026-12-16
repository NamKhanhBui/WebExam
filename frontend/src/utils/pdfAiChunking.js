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
 * Nhận diện lỗi quá thời gian xử lý / quá tải tạm thời (504, 503, 502, AI_TIMEOUT)
 * để luồng đọc PDF AI tự động tách lô 2 trang thành 2 lượt 1 trang thay vì dừng ngang.
 */
export function isTimeoutOrOverloadError(err) {
  if (!err || typeof err !== "object") return false;
  const status = Number(err.status || 0);
  if (status === 504 || status === 503 || status === 502) return true;
  if (err.code === "AI_TIMEOUT") return true;
  const msg = String(err.message || "");
  return /timed?\s*out|gateway\s*timeout|quá\s*thời\s*gian|vượt\s*giới\s*hạn\s*60\s*giây|504/i.test(
    msg
  );
}

/**
 * Tách đôi một lô trang bị timeout (VD: [4, 5] -> [[4], [5]]; [4, 5, 6, 7] -> [[4, 5], [6, 7]]).
 * Trả về null nếu lô chỉ còn 1 trang (không thể tách nhỏ hơn nữa).
 */
export function splitFailedBatch(batchPages = []) {
  if (!Array.isArray(batchPages) || batchPages.length <= 1) return null;
  const mid = Math.ceil(batchPages.length / 2);
  return [batchPages.slice(0, mid), batchPages.slice(mid)];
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

/**
 * Phát hiện "câu hỏi ma" mà AI trích nhầm từ tiêu đề/dòng bảng đáp án ở trang cuối
 * (VD: "Phần III – Trắc nghiệm trả lời ngắn (0,5 điểm/câu; tổng 1,0 điểm)" với short_answer = "1,08").
 */
export function isPhantomAnswerKeyQuestion(q) {
  if (!q || typeof q !== "object") return true;
  const rawText = String(q.text || "").trim();
  const cleanText = stripLeadingQuestionPrefix(rawText);
  if (!cleanText) return true;

  // Tiêu đề phần / bảng đáp án / hướng dẫn chấm (không phải đề bài thực sự)
  if (
    cleanText.length <= 160 &&
    /^(?:(?:[IVX\d]+[\.\)]\s*)?(?:phần\s+[ivx0-9]+|bảng\s+đáp\s+án|đáp\s+án(?:\s+và\s+lời\s+giải)?|hướng\s+dẫn\s+(?:chấm|giải)|giải\s+chi\s+tiết|lời\s+giải(?:\s+chi\s+tiết|\s+tham\s+khảo)?)|mỗi\s+ý\s+đúng|trắc\s+nghiệm\s+(?:nhiều|đúng|trả\s+lời))/i.test(
      cleanText
    )
  ) {
    return true;
  }

  // Câu trắc nghiệm 4 lựa chọn nhưng không có nội dung phương án thực (chỉ lặp A/B/C/D hoặc rỗng)
  if (q.question_type === "multiple_choice") {
    const opts = Array.isArray(q.options) ? q.options : [];
    if (
      opts.length === 0 ||
      opts.every((o) => !String(o?.text || "").trim() || /^[A-D]\.?$/i.test(String(o.text).trim()))
    ) {
      if (cleanText.length <= 80 && /(?:đáp\s+án|câu\s+\d+|phần\s+i)/i.test(rawText)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Loại bỏ các "câu hỏi ma" khỏi mảng questions, đồng thời cứu dữ liệu đáp án (nếu có)
 * đẩy sang answerKey để vẫn ghép được vào câu hỏi thật ở các trang trước.
 */
export function filterPhantomQuestionsAndSalvageAnswers(questions = [], answerKeys = []) {
  const validQuestions = [];
  const salvagedKeys = Array.isArray(answerKeys) ? [...answerKeys] : [];

  for (const q of Array.isArray(questions) ? questions : []) {
    if (!isPhantomAnswerKeyQuestion(q)) {
      validQuestions.push(q);
      continue;
    }
    const qNum =
      Math.floor(Number(q?.question_number)) ||
      (() => {
        const m = String(q?.text || "").match(/^(?:Câu|Cau)\s+(\d+)/i);
        return m ? Number(m[1]) : NaN;
      })();
    if (Number.isFinite(qNum) && qNum >= 1) {
      if (q.question_type === "short_answer" && q.short_answer) {
        salvagedKeys.push({
          question_type: "short_answer",
          question_number: qNum,
          short_answer: q.short_answer,
          explanation: q.explanation || null
        });
      } else if (q.question_type === "multiple_choice" && Array.isArray(q.options)) {
        const correctOpt = q.options.find((o) => o?.is_correct);
        if (correctOpt?.code) {
          salvagedKeys.push({
            question_type: "multiple_choice",
            question_number: qNum,
            mc_answer: correctOpt.code,
            explanation: q.explanation || null
          });
        }
      } else if (q.question_type === "true_false" && Array.isArray(q.options) && q.options.length === 4 && q.answerDetected) {
        const tf = {};
        q.options.forEach((o, idx) => {
          const code = String(o?.code || ["a", "b", "c", "d"][idx]).toLowerCase();
          tf[code] = Boolean(o?.is_correct);
        });
        salvagedKeys.push({
          question_type: "true_false",
          question_number: qNum,
          tf_answers: tf,
          explanation: q.explanation || null
        });
      }
    }
  }

  return { questions: validQuestions, answerKeys: salvagedKeys };
}

/**
 * Loại bỏ tiền tố đánh số câu bị lặp ở đầu nội dung câu hỏi (VD: "Câu 15. Bảng dưới đây..." -> "Bảng dưới đây...").
 * Không cắt nhầm các câu mở đầu tự nhiên như "Câu nói nào sau đây..." vì bắt buộc có số ngay sau "Câu/Bài/Question".
 */
export function stripLeadingQuestionPrefix(rawText) {
  const s = String(rawText ?? "").trim();
  if (!s) return "";
  return s
    .replace(/^(?:(?:Câu|Cau|Question|Bài|Bai)\s+\d+\s*(?:[:.)\-–—]+|\s+(?=[A-ZÀ-Ỹ])))\s*/i, "")
    .trim();
}

/**
 * Loại bỏ bảng Markdown vẽ lại Bảng biến thiên / Bảng xét dấu bị AI sinh thừa vào trường `text`
 * khi câu hỏi đã (hoặc sẽ) dùng ảnh Bảng biến thiên cắt trực tiếp từ đề gốc.
 * Giữ nguyên 100% các bảng số liệu thống kê / bảng tần số ghép nhóm hợp lệ.
 */
export function stripVariationMarkdownTable(rawText, { hasFigure = false, imageNote = "" } = {}) {
  const text = String(rawText ?? "");
  if (!text.includes("|")) return text;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const isTableLine = (line) => {
    const t = line.trim();
    return t.startsWith("|") && t.endsWith("|") && t.length >= 3;
  };
  const isDividerLine = (line) => {
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
  };

  const mentionsVariation = /bảng\s+(?:biến\s+thiên|xét\s+dấu)/i.test(`${text}\n${imageNote || ""}`);
  const out = [];
  let i = 0;

  while (i < lines.length) {
    if (isTableLine(lines[i]) && i + 1 < lines.length && isTableLine(lines[i + 1]) && isDividerLine(lines[i + 1])) {
      const start = i;
      i += 2;
      while (i < lines.length && isTableLine(lines[i])) {
        i += 1;
      }
      const blockLines = lines.slice(start, i);
      const blockText = blockLines.join("\n");
      const firstCells = blockLines
        .filter((_, idx) => idx !== 1)
        .map((ln) =>
          ln
            .trim()
            .replace(/^\|/, "")
            .split("|")[0]
            .replace(/\$/g, "")
            .trim()
        );

      const hasArrows = /\\(?:searrow|nearrow|downarrow|uparrow)|[↘↗↓↑]/.test(blockText);
      const hasXRow = firstCells.some((c) => /^x$/i.test(c));
      const hasDerivativeRow = firstCells.some((c) => /^(?:y'|[fgh]'\s*\(x\))$/i.test(c));
      const isVariationTable = hasArrows || (hasXRow && hasDerivativeRow);

      if (isVariationTable && (hasFigure || mentionsVariation)) {
        continue;
      }
      out.push(...blockLines);
      continue;
    }

    out.push(lines[i]);
    i += 1;
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Chuẩn hóa mã đáp án Phần I (VD: "Chọn C.", "B", "d)" -> "C", "B", "D").
 */
export function normalizeMcAnswerCode(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toUpperCase();
  const direct = s.match(/^([A-D])(?:[.):\s]|$)/);
  if (direct) return direct[1];
  const pick = s.match(/(?:CHỌN|CHON|ĐÁP ÁN|DAP AN)\s*[:.]?\s*([A-D])\b/);
  return pick ? pick[1] : null;
}

/**
 * Chuẩn hóa giá trị Đúng/Sai của 1 ý Phần II (hỗ trợ boolean, "Đ", "S", "Đúng", "Sai", "T", "F", "True", "False").
 */
export function parseBoolAnswerToken(val) {
  if (typeof val === "boolean") return val;
  if (val === null || val === undefined) return null;
  const s = String(val).trim().toLowerCase();
  if (/^(?:đ|đúng|dung|d|t|true|1|x|✓)$/.test(s)) return true;
  if (/^(?:s|sai|f|false|0)$/.test(s)) return false;
  return null;
}

/**
 * Chuẩn hóa tập đáp án Phần II thành object { a?: boolean, b?: boolean, c?: boolean, d?: boolean }.
 * Hỗ trợ dạng object ({ a: true, b: false... }), mảng 4 phần tử (["Đúng","Sai","Đúng","Sai"]),
 * hoặc chuỗi gọn ("Đ-S-Đ-S", "a-Đ, b-S, c-Đ, d-S").
 */
export function normalizeTfAnswerMap(raw) {
  const out = {};
  if (!raw) return out;
  const keys = ["a", "b", "c", "d"];

  if (Array.isArray(raw)) {
    raw.forEach((item, idx) => {
      if (idx < 4) {
        const parsed = parseBoolAnswerToken(item);
        if (parsed !== null) out[keys[idx]] = parsed;
      }
    });
    return out;
  }

  if (typeof raw === "string") {
    const str = raw.trim();
    const keyedMatches = [...str.matchAll(/\b([a-d])\s*[:.)-]\s*(đúng|dung|sai|true|false|đ|d|s|t|f)\b/gi)];
    if (keyedMatches.length > 0) {
      for (const m of keyedMatches) {
        const parsed = parseBoolAnswerToken(m[2]);
        if (parsed !== null) out[m[1].toLowerCase()] = parsed;
      }
      return out;
    }
    const tokens = str
      .split(/[\s,;/|-]+/)
      .map((t) => parseBoolAnswerToken(t))
      .filter((v) => v !== null);
    tokens.slice(0, 4).forEach((v, idx) => {
      out[keys[idx]] = v;
    });
    return out;
  }

  if (typeof raw === "object") {
    for (const k of keys) {
      const val = raw[k] ?? raw[k.toUpperCase()];
      const parsed = parseBoolAnswerToken(val);
      if (parsed !== null) out[k] = parsed;
    }
  }
  return out;
}

/**
 * Chuẩn hóa đáp số Phần III (tối đa 4 ký tự, tự tách bỏ đơn vị đo như "0,04 s", "144 cm/s", "0,48 μm", giữ dấu phẩy thập phân VN).
 */
export function normalizeShortAnswerValue(raw) {
  if (raw === null || raw === undefined) return "";
  const cleaned = String(raw).replace(/\$/g, "").trim();
  if (!cleaned) return "";
  const numMatch = cleaned.match(/^-?[0-9]+(?:[.,][0-9]+)?/);
  if (numMatch) {
    return numMatch[0].slice(0, 4);
  }
  return cleaned.replace(/\s+/g, "").replace(/\.$/, "").slice(0, 4);
}

/**
 * Kiểm tra chuỗi text có phải là nhãn giữ chỗ nối tiếp (VD: "", "(tiếp theo)", "Tiếp theo", "Câu 1")
 * khi 1 câu hỏi bị tách ngang giữa 2 lô trang PDF.
 */
function isContinuationStubText(rawText) {
  const s = String(rawText ?? "").trim();
  if (!s) return true;
  if (
    /^(?:\(?\s*(?:tiếp\s*theo|tiep\s*theo|nối\s*tiếp|continued|cont\.?)\s*\)?\.?|câu\s+\d+\.?\s*(?:\(?\s*tiếp\s*theo\s*\)?)?)$/i.test(
      s
    )
  ) {
    return true;
  }
  return false;
}

function mergeQuestionOptionsByCode(qType, prevOpts = [], nextOpts = []) {
  const isTf = qType === "true_false";
  const orderedCodes = isTf ? ["a", "b", "c", "d"] : ["A", "B", "C", "D"];
  const byCode = new Map();

  const ingest = (list) => {
    (Array.isArray(list) ? list : []).forEach((o, idx) => {
      const rawCode = String(o?.code || orderedCodes[idx] || "").trim();
      const normCode = isTf ? rawCode.toLowerCase() : rawCode.toUpperCase();
      if (!normCode) return;
      const text = String(o?.text || "").trim();
      const existing = byCode.get(normCode);
      if (!existing) {
        byCode.set(normCode, {
          ...o,
          code: normCode,
          text,
          is_correct: Boolean(o?.is_correct)
        });
      } else {
        byCode.set(normCode, {
          ...existing,
          text: existing.text || text,
          is_correct: Boolean(existing.is_correct || o?.is_correct)
        });
      }
    });
  };

  ingest(prevOpts);
  ingest(nextOpts);

  const merged = [];
  for (const code of orderedCodes) {
    if (byCode.has(code)) {
      merged.push(byCode.get(code));
      byCode.delete(code);
    }
  }
  for (const rest of byCode.values()) {
    merged.push(rest);
  }
  return merged;
}

/**
 * Ghép tự động các câu hỏi bị tách ngang qua ranh giới 2 lô trang PDF
 * (VD: cuối trang 2 có đề bài + hình vẽ của Phần II Câu 1, đầu trang 3 mới có các ý a), b), c), d);
 * hoặc a), b) ở cuối trang trước và c), d) ở đầu trang sau).
 */
export function mergeSplitBatchQuestions(questions = []) {
  const list = Array.isArray(questions) ? questions : [];
  if (list.length <= 1) return list;

  const merged = [];

  for (const rawNext of list) {
    if (!rawNext || typeof rawNext !== "object") continue;
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    const nextType = rawNext.question_type || "multiple_choice";
    const nextOpts = Array.isArray(rawNext.options) ? rawNext.options : [];
    const nextHasRealOpts = nextOpts.some((o) => String(o?.text || "").trim().length > 0);
    const nextIsStub = isContinuationStubText(rawNext.text);

    let canMergeIntoPrev = false;
    if (
      prev &&
      prev.question_type === nextType &&
      (nextType === "true_false" || nextType === "multiple_choice")
    ) {
      const prevOpts = Array.isArray(prev.options) ? prev.options : [];
      const prevNeedsOptions =
        prevOpts.length < 4 || prevOpts.some((o) => !String(o?.text || "").trim());
      const prevNum = Math.floor(Number(prev.question_number));
      const nextNum = Math.floor(Number(rawNext.question_number));
      const sameExplicitNumber =
        Number.isFinite(prevNum) &&
        prevNum >= 1 &&
        Number.isFinite(nextNum) &&
        nextNum === prevNum;
      const missingNextNumber = !Number.isFinite(nextNum) || nextNum < 1;

      if (prevNeedsOptions && nextHasRealOpts) {
        if (sameExplicitNumber || (missingNextNumber && nextIsStub)) {
          canMergeIntoPrev = true;
        }
      }
    }

    if (!canMergeIntoPrev) {
      merged.push(rawNext);
      continue;
    }

    const combinedOptions = mergeQuestionOptionsByCode(nextType, prev.options, nextOpts);
    const prevText = String(prev.text || "").trim();
    const nextText = String(rawNext.text || "").trim();
    let combinedText = prevText;
    if (!prevText && !nextIsStub) {
      combinedText = nextText;
    } else if (
      prevText &&
      !nextIsStub &&
      nextText !== prevText &&
      !prevText.includes(nextText)
    ) {
      combinedText = `${prevText}\n${nextText}`;
    }

    const combinedDetected = Boolean(prev.answerDetected || rawNext.answerDetected);
    const finalDetected =
      nextType === "true_false"
        ? combinedDetected && combinedOptions.length === 4
        : combinedDetected && combinedOptions.some((o) => o.is_correct);

    merged[merged.length - 1] = {
      ...prev,
      text: combinedText,
      passage: prev.passage || rawNext.passage || null,
      options: combinedOptions,
      figure_box: prev.figure_box || rawNext.figure_box || null,
      image_note: prev.image_note || rawNext.image_note || null,
      imageNote: prev.imageNote || rawNext.imageNote || null,
      explanation: prev.explanation || rawNext.explanation || null,
      answerDetected: finalDetected,
      answerSource: finalDetected
        ? prev.answerDetected
          ? prev.answerSource || "ai"
          : rawNext.answerSource || "ai"
        : "missing"
    };
  }

  return merged;
}

/**
 * Đối chiếu và gộp bảng đáp án / lời giải cuối đề (từ các lô trang sau) vào danh sách câu hỏi
 * đã trích xuất ở các lô trang trước theo cặp (question_type, question_number), kèm fallback theo thứ tự.
 */
export function mergeAiAnswerKeyIntoQuestions(questions = [], answerKeys = []) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  if (!Array.isArray(answerKeys) || answerKeys.length === 0) return questions;

  // 1. Gom & hợp nhất các bản ghi answer_key cùng (question_type, question_number)
  // (hỗ trợ trường hợp 1 câu Phần II hoặc lời giải bị tách ngang 2 trang ở 2 lô khác nhau)
  const keyMap = new Map();
  for (const rawEntry of answerKeys) {
    if (!rawEntry || typeof rawEntry !== "object") continue;
    const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawEntry.question_type)
      ? rawEntry.question_type
      : null;
    const qNum = Math.floor(Number(rawEntry.question_number));
    if (!qType || !Number.isFinite(qNum) || qNum < 1) continue;

    const mapKey = `${qType}#${qNum}`;
    const existing = keyMap.get(mapKey) || {
      question_type: qType,
      question_number: qNum,
      mc_answer: null,
      tf_answers: {},
      short_answer: "",
      explanation: ""
    };

    if (qType === "multiple_choice") {
      const code = normalizeMcAnswerCode(rawEntry.mc_answer);
      if (code) existing.mc_answer = code;
    } else if (qType === "true_false") {
      const tfMap = normalizeTfAnswerMap(rawEntry.tf_answers);
      existing.tf_answers = { ...existing.tf_answers, ...tfMap };
    } else if (qType === "short_answer") {
      const shortVal = normalizeShortAnswerValue(rawEntry.short_answer);
      if (shortVal) existing.short_answer = shortVal;
    }

    const exp = rawEntry.explanation ? String(rawEntry.explanation).trim() : "";
    if (exp) {
      existing.explanation = existing.explanation
        ? `${existing.explanation}\n${exp}`
        : exp;
    }

    keyMap.set(mapKey, existing);
  }

  if (keyMap.size === 0) return questions;

  // 2. Ghép vào từng câu hỏi
  const seqCounter = { multiple_choice: 0, true_false: 0, short_answer: 0 };

  return questions.map((q) => {
    const qType = ["multiple_choice", "true_false", "short_answer"].includes(q?.question_type)
      ? q.question_type
      : "multiple_choice";
    seqCounter[qType] += 1;
    const explicitNum = Math.floor(Number(q?.question_number));
    const qNum = Number.isFinite(explicitNum) && explicitNum >= 1 ? explicitNum : seqCounter[qType];

    const entry =
      keyMap.get(`${qType}#${qNum}`) ||
      (qNum !== seqCounter[qType] ? keyMap.get(`${qType}#${seqCounter[qType]}`) : null);

    if (!entry) return q;

    const next = { ...q };

    // Bổ sung lời giải chi tiết nếu câu hỏi chưa có
    if (!next.explanation && entry.explanation) {
      next.explanation = entry.explanation;
    }

    // Nếu câu hỏi đã nhận diện đáp án trực tiếp trong đề thì giữ nguyên đáp án đó
    if (next.answerDetected) {
      return next;
    }

    if (qType === "multiple_choice" && entry.mc_answer && Array.isArray(next.options)) {
      const hasMatch = next.options.some(
        (o) => String(o?.code || "").trim().toUpperCase() === entry.mc_answer
      );
      if (hasMatch) {
        next.options = next.options.map((o) => ({
          ...o,
          is_correct: String(o?.code || "").trim().toUpperCase() === entry.mc_answer
        }));
        next.answerDetected = true;
        next.answerSource = entry.explanation ? "solution" : "answer_table";
      }
    } else if (qType === "true_false" && Array.isArray(next.options) && next.options.length === 4) {
      const tf = entry.tf_answers || {};
      const keys = ["a", "b", "c", "d"];
      if (keys.every((k) => typeof tf[k] === "boolean")) {
        next.options = next.options.map((o, idx) => {
          const code = String(o?.code || keys[idx]).trim().toLowerCase();
          return {
            ...o,
            is_correct: Boolean(tf[code] ?? tf[keys[idx]])
          };
        });
        next.answerDetected = true;
        next.answerSource = entry.explanation ? "solution" : "answer_table";
      }
    } else if (qType === "short_answer" && entry.short_answer) {
      next.short_answer = entry.short_answer;
      next.answerDetected = true;
      next.answerSource = entry.explanation ? "solution" : "answer_table";
    }

    return next;
  });
}

/**
 * Nén danh sách số trang tăng dần thành chuỗi phạm vi ngắn gọn (VD: [15,16,17,20] -> "15-17, 20").
 */
export function formatCompactPageSpec(pages = []) {
  const sorted = Array.from(
    new Set(
      (Array.isArray(pages) ? pages : [])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 1)
    )
  ).sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  const ranges = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(", ");
}

/**
 * Tạo metadata giải thích khi quá trình quét PDF bằng AI dừng giữa chừng (do chạm hạn mức 429,
 * quá tải 503/504, mất mạng hoặc người dùng chủ động bấm Dừng & giữ câu đã đọc).
 */
export function buildPartialStopInfo({
  completedPages = [],
  failedBatchPages = [],
  remainingQueue = [],
  totalTargetPages = 0,
  extractedCount = 0,
  reason = "",
  status = 0,
  aborted = false
} = {}) {
  const doneList = Array.from(
    new Set(
      (Array.isArray(completedPages) ? completedPages : [])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 1)
    )
  ).sort((a, b) => a - b);

  const flatRemaining = [
    ...(Array.isArray(failedBatchPages) ? failedBatchPages : []),
    ...(Array.isArray(remainingQueue) ? remainingQueue.flat() : [])
  ]
    .map((n) => Math.floor(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 1);

  const remainingPages = Array.from(new Set(flatRemaining)).sort((a, b) => a - b);
  const completedRange = formatCompactPageSpec(doneList);
  const resumeRange = formatCompactPageSpec(remainingPages);
  const resumeFromPage = remainingPages.length > 0 ? remainingPages[0] : null;
  const lastCompletedPage = doneList.length > 0 ? doneList[doneList.length - 1] : null;

  const isRateLimit =
    Number(status) === 429 || /giới hạn|free tier|rate limit|quota|429/i.test(String(reason || ""));

  const reasonLabel = aborted
    ? "Bạn đã chủ động dừng quét giữa chừng"
    : isRateLimit
      ? "API Gemini đã chạm giới hạn lượt đọc (Free Tier)"
      : String(reason || "").trim() || "Quá trình đọc AI bị gián đoạn";

  const doneSummary = completedRange ? `trang ${completedRange}` : `${doneList.length} trang`;
  const resumeHint = resumeRange
    ? ` Bạn có thể lưu ngay ${extractedCount} câu đã trích, rồi quét tiếp phạm vi "${resumeRange}" sau.`
    : "";

  return {
    aborted: Boolean(aborted),
    isRateLimit,
    status: Number(status) || 0,
    reason: reasonLabel,
    completedPages: doneList,
    completedRange,
    lastCompletedPage,
    remainingPages,
    resumeFromPage,
    resumeRange,
    totalTargetPages: Math.max(doneList.length + remainingPages.length, Number(totalTargetPages) || 0),
    extractedCount: Math.max(0, Number(extractedCount) || 0),
    message: `${reasonLabel}${resumeFromPage ? ` tại trang ${resumeFromPage}` : ""}. Hệ thống đã giữ lại ${extractedCount} câu hỏi từ ${doneSummary}.${resumeHint}`
  };
}
