import { normalizeSubjectName } from "../../api/_bulkAndScoreboardLogic.js";

export const DEFAULT_SPLIT_RATIO = 0.5;
export const MIN_SPLIT_RATIO = 0.35;
export const MAX_SPLIT_RATIO = 0.65;

/**
 * Kiểm tra xem đề thi / tên môn có phải môn Tiếng Anh hay không.
 * Sử dụng chuẩn hóa tên môn dùng chung để hỗ trợ mọi biến thể ("Tiếng Anh", "English", "Anh văn", ...).
 */
export function isEnglishExam(examOrSubject) {
  const raw =
    typeof examOrSubject === "string"
      ? examOrSubject
      : examOrSubject?.subject ?? examOrSubject?.exam?.subject ?? "";
  if (!raw || !String(raw).trim()) return false;
  return normalizeSubjectName(raw) === "Tiếng Anh";
}

/**
 * Gom các câu hỏi liên tiếp có cùng nội dung `passage` thành danh sách bài đọc.
 * Mỗi nhóm chứa vị trí bắt đầu/kết thúc (0-based), danh sách questionIds và nhãn hiển thị.
 */
export function extractPassageGroups(items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const groups = [];
  let i = 0;

  while (i < items.length) {
    const passageText = String(items[i]?.passage || "").trim();
    if (!passageText) {
      i += 1;
      continue;
    }

    const startIndex = i;
    const questionIds = [items[i].id];
    let endIndex = i;

    while (
      endIndex + 1 < items.length &&
      String(items[endIndex + 1]?.passage || "").trim() === passageText
    ) {
      endIndex += 1;
      questionIds.push(items[endIndex].id);
    }

    const groupIndex = groups.length;
    const rangeLabel =
      endIndex > startIndex
        ? `Câu ${startIndex + 1} – Câu ${endIndex + 1}`
        : `Câu ${startIndex + 1}`;

    groups.push({
      id: `passage-${groupIndex}`,
      index: groupIndex,
      title: `Bài đọc ${groupIndex + 1}`,
      rangeLabel,
      startIndex,
      endIndex,
      firstQuestionId: items[startIndex].id,
      questionIds,
      text: passageText
    });

    i = endIndex + 1;
  }

  return groups;
}

/**
 * Tìm nhóm bài đọc chứa một câu hỏi cụ thể theo questionId.
 */
export function findPassageGroupForQuestion(groups = [], questionId) {
  if (!Array.isArray(groups) || groups.length === 0 || questionId == null) return null;
  return groups.find((g) => g.questionIds.includes(questionId)) || null;
}

/**
 * Xác định bài đọc đang hiển thị ở nửa màn hình bên trái:
 * 1. Nếu học sinh đang ghim cứng một bài đọc (`pinnedPassageId`) và bài đó tồn tại -> ưu tiên giữ nguyên bài đó.
 * 2. Nếu học sinh vừa chọn xem một bài đọc (`selectedPassageId`) -> hiển thị bài đó.
 * 3. Nếu đang ở chế độ tự động theo câu hỏi (`activeQuestionId`) -> hiển thị bài đọc của câu hỏi đó.
 * 4. Fallback về bài đọc đầu tiên trong phần thi.
 */
export function resolveDisplayedPassageGroup({
  groups = [],
  pinnedPassageId = null,
  selectedPassageId = null,
  activeQuestionId = null
}) {
  if (!Array.isArray(groups) || groups.length === 0) return null;

  if (pinnedPassageId) {
    const pinned = groups.find((g) => g.id === pinnedPassageId);
    if (pinned) return pinned;
  }

  if (selectedPassageId) {
    const selected = groups.find((g) => g.id === selectedPassageId);
    if (selected) return selected;
  }

  if (activeQuestionId != null) {
    const byQuestion = findPassageGroupForQuestion(groups, activeQuestionId);
    if (byQuestion) return byQuestion;
  }

  return groups[0];
}

/**
 * Tự động xác định trạng thái chia 3 màn hình (Bài đọc | Làm bài | Phiếu trả lời) hay 2 màn hình:
 * - Khi học sinh đang ở câu thuộc một bài đọc -> tự động chia 3 phần với bài đọc đó.
 * - Khi học sinh ở câu lẻ (không phải bài đọc) -> giữ 2 phần bình thường.
 * - Nếu học sinh chủ động bấm "Bỏ ghim" cho bài đọc hiện tại (`dismissedPassageId`) -> tạm về 2 phần
 *   cho bài đó cho tới khi bấm "Ghim bài đọc" lại hoặc chuyển sang bài đọc khác.
 */
export function resolveAutoSplitReading({
  hasEnglishPassages = false,
  groups = [],
  activeQuestionId = null,
  pinnedPassageId = null,
  dismissedPassageId = null
} = {}) {
  if (!hasEnglishPassages || !Array.isArray(groups) || groups.length === 0) {
    return { isSplitActive: false, activeGroup: null };
  }

  if (pinnedPassageId) {
    const pinned = groups.find((g) => g.id === pinnedPassageId);
    if (pinned) {
      return { isSplitActive: true, activeGroup: pinned };
    }
  }

  const activeGroup =
    activeQuestionId != null ? findPassageGroupForQuestion(groups, activeQuestionId) : null;

  if (!activeGroup) {
    return { isSplitActive: false, activeGroup: null };
  }

  if (dismissedPassageId && dismissedPassageId === activeGroup.id) {
    return { isSplitActive: false, activeGroup };
  }

  return { isSplitActive: true, activeGroup };
}

/**
 * Giới hạn tỷ lệ chiều rộng khung bài đọc trong khoảng an toàn [0.35, 0.65].
 */
export function clampSplitRatio(ratio) {
  const num = Number(ratio);
  if (!Number.isFinite(num)) return DEFAULT_SPLIT_RATIO;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, num));
}

/**
 * Đảo ngẫu nhiên một mảng bằng thuật toán Fisher-Yates (không làm thay đổi mảng gốc).
 */
export function shuffleArray(items = [], rng = Math.random) {
  const arr = Array.isArray(items) ? [...items] : [];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Đảo thứ tự câu hỏi theo từng khối bài:
 * - Các câu hỏi dùng chung 1 đoạn văn (`passage`) luôn đi liền nhau thành 1 khối bài đọc
 *   và CHỈ đảo thứ tự câu hỏi trong CÙNG bài đọc đó (không trộn chéo giữa các bài đọc khác nhau).
 * - Các câu hỏi lẻ không có đoạn văn (VD: sắp xếp câu, ngữ pháp...) đứng liền nhau thành khối
 *   và được đảo thứ tự câu bên trong khối.
 * - Thứ tự các bài đọc và khối câu lẻ cũng được đảo ngẫu nhiên giữa các lượt làm bài.
 */
export function shuffleQuestionsPreservingPassages(items = [], rng = Math.random) {
  if (!Array.isArray(items) || items.length <= 1) {
    return Array.isArray(items) ? [...items] : [];
  }

  const blocks = [];
  const passageBlockMap = new Map();
  let currentStandaloneBlock = null;

  for (const q of items) {
    const passageText = String(q?.passage || "").trim();
    if (passageText) {
      currentStandaloneBlock = null;
      let block = passageBlockMap.get(passageText);
      if (!block) {
        block = { kind: "passage", passageText, items: [] };
        passageBlockMap.set(passageText, block);
        blocks.push(block);
      }
      block.items.push(q);
    } else {
      if (!currentStandaloneBlock) {
        currentStandaloneBlock = { kind: "standalone", items: [] };
        blocks.push(currentStandaloneBlock);
      }
      currentStandaloneBlock.items.push(q);
    }
  }

  const shuffledBlocks = shuffleArray(blocks, rng).map((block) => ({
    ...block,
    items: shuffleArray(block.items, rng)
  }));

  return shuffledBlocks.flatMap((block) => block.items);
}

/**
 * Đảo câu hỏi và các phương án / ý nhỏ trong cùng một phần thi (áp dụng cho cả đề thi và đề luyện tập):
 * - Phần I (multiple_choice): đảo câu (giữ liền khối bài đọc nếu có) + đảo 4 phương án A, B, C, D.
 * - Phần II (true_false): đảo câu + đảo thứ tự 4 ý Đúng/Sai a, b, c, d.
 * - Phần III (short_answer): đảo thứ tự các câu trả lời ngắn.
 */
export function shuffleSectionQuestions(
  filteredQuestions = [],
  questionType = "multiple_choice",
  rng = Math.random
) {
  const ordered = shuffleQuestionsPreservingPassages(filteredQuestions, rng);
  if (questionType === "multiple_choice" || questionType === "true_false") {
    return ordered.map((q) => ({
      ...q,
      options: shuffleArray(q.options || [], rng)
    }));
  }
  return ordered;
}
