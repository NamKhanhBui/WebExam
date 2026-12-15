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
 * Giới hạn tỷ lệ chiều rộng khung bài đọc trong khoảng an toàn [0.35, 0.65].
 */
export function clampSplitRatio(ratio) {
  const num = Number(ratio);
  if (!Number.isFinite(num)) return DEFAULT_SPLIT_RATIO;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, num));
}
