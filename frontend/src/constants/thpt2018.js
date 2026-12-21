export const GRADE_LEVELS = [
  { value: "10", label: "Khối 10" },
  { value: "11", label: "Khối 11" },
  { value: "12", label: "Khối 12" }
];

export function normalizeGradeLevel(val) {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "10" || s === "11" || s === "12") return s;
  // Ôn thi tốt nghiệp THPT (thpt_qg) mặc định gộp vào Khối 12
  return "12";
}

export function getGradeLabel(val) {
  const norm = normalizeGradeLevel(val);
  const found = GRADE_LEVELS.find((g) => g.value === norm);
  return found ? found.label : `Khối ${norm}`;
}

export const SEMESTERS = [
  { value: "1", label: "Học kỳ 1", shortLabel: "Kỳ 1" },
  { value: "2", label: "Học kỳ 2", shortLabel: "Kỳ 2" }
];

export const EXAM_SEMESTER_OPTIONS = [
  { value: "1", label: "Học kỳ 1", shortLabel: "Kỳ 1" },
  { value: "2", label: "Học kỳ 2", shortLabel: "Kỳ 2" },
  { value: "mixed", label: "Trộn Kỳ 1 + Kỳ 2", shortLabel: "Kỳ 1 & 2" }
];

export function normalizeSemester(val, { allowMixed = false, defaultValue = "1" } = {}) {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "1" || s === "hk1" || s === "ky1") return "1";
  if (s === "2" || s === "hk2" || s === "ky2") return "2";
  if (s === "mixed" || s === "both" || s === "all") {
    return allowMixed ? "mixed" : defaultValue;
  }
  return defaultValue;
}

export function getSemesterLabel(val, { short = false } = {}) {
  const s = String(val ?? "").trim().toLowerCase();
  const found = EXAM_SEMESTER_OPTIONS.find((opt) => opt.value === s);
  if (!found) return "";
  return short ? found.shortLabel : found.label;
}

import {
  CANONICAL_THPT_SUBJECTS,
  normalizeSubjectName,
  normalizeSubjectList,
  canUserManageSubject,
  isTeacherOnlyUser,
  getUserAssignedSubjects
} from "../../api/_bulkAndScoreboardLogic.js";

export {
  normalizeSubjectName,
  normalizeSubjectList,
  canUserManageSubject,
  isTeacherOnlyUser,
  getUserAssignedSubjects
};

export const THPT_SUBJECTS = CANONICAL_THPT_SUBJECTS;

export function getDefaultExamDuration(subject) {
  return normalizeSubjectName(subject) === "Toán" ? 90 : 50;
}

export const QUESTION_TYPES = [
  {
    value: "multiple_choice",
    partLabel: "Phần I",
    shortLabel: "4 lựa chọn (A, B, C, D)",
    sectionTitle: "Phần I. Câu trắc nghiệm nhiều phương án lựa chọn",
    sectionGuide: "Mỗi câu hỏi học sinh chỉ chọn một phương án trả lời duy nhất."
  },
  {
    value: "true_false",
    partLabel: "Phần II",
    shortLabel: "Đúng / Sai (4 ý a, b, c, d)",
    sectionTitle: "Phần II. Câu trắc nghiệm đúng sai",
    sectionGuide:
      "Trong mỗi ý a), b), c), d) ở mỗi câu, học sinh chọn Đúng hoặc Sai (1 ý đúng: 0,1đ; 2 ý: 0,25đ; 3 ý: 0,5đ; 4 ý: 1,0đ)."
  },
  {
    value: "short_answer",
    partLabel: "Phần III",
    shortLabel: "Trả lời ngắn (điền đáp số)",
    sectionTitle: "Phần III. Câu trắc nghiệm trả lời ngắn",
    sectionGuide:
      "Học sinh tính toán và điền đáp số tối đa 4 ký tự gồm chữ số, dấu âm (-) và dấu phẩy (,). Ví dụ: -2,5 hoặc 2026."
  }
];

export function getQuestionTypeMeta(type) {
  return (
    QUESTION_TYPES.find((t) => t.value === (type || "multiple_choice")) ||
    QUESTION_TYPES[0]
  );
}

export const GDPT_2018_PRESETS = [
  {
    id: "math_tn",
    label: "Đề chuẩn TN THPT môn Toán (12 + 4 + 6, 90 phút)",
    duration: 90,
    mc: 12,
    tf: 4,
    sa: 6
  },
  {
    id: "sci_tn",
    label: "Đề chuẩn TN THPT Lý / Hóa / Sinh / Địa (18 + 4 + 6, 50 phút)",
    duration: 50,
    mc: 18,
    tf: 4,
    sa: 6
  },
  {
    id: "soc_tn",
    label: "Đề chuẩn TN THPT Sử / GDKT&PL / Tin / Công nghệ (24 + 4 + 0, 50 phút)",
    duration: 50,
    mc: 24,
    tf: 4,
    sa: 0
  },
  {
    id: "eng_tn",
    label: "Đề chuẩn TN THPT môn Tiếng Anh (40 + 0 + 0, 50 phút)",
    duration: 50,
    mc: 40,
    tf: 0,
    sa: 0
  },
  {
    id: "quiz_45",
    label: "Kiểm tra định kỳ 45 phút (12 + 2 + 4, 45 phút)",
    duration: 45,
    mc: 12,
    tf: 2,
    sa: 4
  },
  {
    id: "quiz_15",
    label: "Kiểm tra thường xuyên 15 phút (6 + 2 + 2, 15 phút)",
    duration: 15,
    mc: 6,
    tf: 2,
    sa: 2
  }
];

export function sanitizeShortAnswer(raw) {
  let s = String(raw ?? "").replace(/\s+/g, "");
  let out = "";
  let hasDecimal = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "-" && out.length === 0) {
      out += ch;
    } else if (ch >= "0" && ch <= "9") {
      out += ch;
    } else if ((ch === "," || ch === ".") && !hasDecimal && out.length > 0 && out !== "-") {
      out += ch;
      hasDecimal = true;
    }
    if (out.length >= 4) break;
  }
  return out;
}

export function isValidShortAnswerFormat(val) {
  const s = String(val ?? "").trim();
  if (!s || s.length > 4) return false;
  return /^-?[0-9]+([.,][0-9]+)?$/.test(s);
}

// Kiểm tra trạng thái hoàn thành của từng câu hỏi (hỗ trợ cả câu Đúng/Sai 4 ý)
export function getQuestionProgressState(question, answerVal) {
  const qType = question?.question_type || "multiple_choice";

  if (qType === "short_answer") {
    const clean = String(answerVal ?? "").trim();
    if (!clean) return "unanswered";
    return isValidShortAnswerFormat(clean) ? "answered" : "partial";
  }

  if (qType === "true_false") {
    if (!answerVal || typeof answerVal !== "object" || Array.isArray(answerVal)) {
      return "unanswered";
    }
    const opts = Array.isArray(question?.options) ? question.options : [];
    const total = opts.length || 4;
    let done = 0;
    opts.forEach((o) => {
      const v = answerVal[o.code] ?? answerVal[String(o.code).toLowerCase()];
      if (typeof v === "boolean") done += 1;
    });
    if (done === 0) return "unanswered";
    if (done < total) return "partial";
    return "answered";
  }

  return typeof answerVal === "string" && answerVal.trim().length > 0
    ? "answered"
    : "unanswered";
}

// Bộ câu hỏi mẫu chuẩn Chương trình GDPT 2018 có công thức KaTeX (phân số, tích phân, căn thức, tập hợp)
export const SAMPLE_THPT_2018_QUESTIONS = [
  {
    question_type: "multiple_choice",
    text: "Tìm tập xác định $D$ của hàm số sau trên tập số thực $\\mathbb{R}$: $$y = \\frac{\\sqrt{2x - 4}}{x - 3}$$",
    options: [
      { code: "A", text: "$D = [2; +\\infty) \\setminus \\{3\\}$", is_correct: true },
      { code: "B", text: "$D = (2; +\\infty) \\setminus \\{3\\}$", is_correct: false },
      { code: "C", text: "$D = \\mathbb{R} \\setminus \\{3\\}$", is_correct: false },
      { code: "D", text: "$D = (-\\infty; 2] \\cup (3; +\\infty)$", is_correct: false }
    ]
  },
  {
    question_type: "multiple_choice",
    text: "Tính giá trị của tích phân sau: $$I = \\int_{0}^{1} \\left(3x^2 + \\frac{1}{\\sqrt{x + 1}}\\right)\\,dx$$",
    options: [
      { code: "A", text: "$2\\sqrt{2} - 1$", is_correct: true },
      { code: "B", text: "$2\\sqrt{2} + 1$", is_correct: false },
      { code: "C", text: "$\\sqrt{2} - 1$", is_correct: false },
      { code: "D", text: "$2\\sqrt{2} - 2$", is_correct: false }
    ]
  },
  {
    question_type: "multiple_choice",
    text: "Trong không gian $Oxyz$, mặt phẳng $(P): 2x - y + 3z - 6 = 0$ có một vectơ pháp tuyến là:",
    options: [
      { code: "A", text: "$\\vec{n} = (2; 1; 3)$", is_correct: false },
      { code: "B", text: "$\\vec{n} = (2; -1; -6)$", is_correct: false },
      { code: "C", text: "$\\vec{n} = (2; -1; 3)$", is_correct: true },
      { code: "D", text: "$\\vec{n} = (-2; -1; 3)$", is_correct: false }
    ]
  },
  {
    question_type: "true_false",
    text: "Cho hàm số $f(x) = x^3 - 3x^2 + 4$ xác định với mọi $x \\in \\mathbb{R}$. Xét tính đúng sai của các mệnh đề sau:",
    options: [
      { code: "a", text: "Đạo hàm của hàm số là $f'(x) = 3x^2 - 6x$ với mọi $x \\in \\mathbb{R}$.", is_correct: true },
      { code: "b", text: "Hàm số đồng biến trên khoảng $(0; 2)$.", is_correct: false },
      { code: "c", text: "Giá trị tích phân $\\int_{0}^{2} f'(x)\\,dx = -4$.", is_correct: true },
      { code: "d", text: "Giá trị nhỏ nhất của $f(x)$ trên đoạn $[-1; 3]$ bằng $0$.", is_correct: true }
    ]
  },
  {
    question_type: "true_false",
    text: "Một vật chuyển động thẳng với vận tốc $v(t) = 6t - 2t^2\\;(\\text{m/s})$ với $t \\in [0; +\\infty)$. Xét các mệnh đề:",
    options: [
      { code: "a", text: "Vận tốc tại thời điểm $t = 1\\;\\text{s}$ là $v(1) = 4\\;\\text{m/s}$.", is_correct: true },
      { code: "b", text: "Vật dừng lại tại thời điểm $t = 3\\;\\text{s}$.", is_correct: true },
      { code: "c", text: "Gia tốc $a(t) = v'(t)$ tại $t = 2\\;\\text{s}$ bằng $2\\;\\text{m/s}^2$.", is_correct: false },
      { code: "d", text: "Quãng đường đi được là $S = \\int_{0}^{3} (6t - 2t^2)\\,dt = 9\\;\\text{m}$.", is_correct: true }
    ]
  },
  {
    question_type: "short_answer",
    text: "Tính giá trị của tích phân sau: $$I = \\int_{1}^{4} \\frac{3}{2\\sqrt{x}}\\,dx$$",
    short_answer: "3"
  },
  {
    question_type: "short_answer",
    text: "Tìm nghiệm thực $x \\in \\mathbb{R}$ của phương trình $2x + 5 = 0$ (viết dưới dạng số thập phân).",
    short_answer: "-2,5"
  }
];
