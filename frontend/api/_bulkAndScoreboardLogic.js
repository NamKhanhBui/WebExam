import { normalizeClassCode } from "./_examLogic.js";

const READABLE_PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const CANONICAL_THPT_SUBJECTS = [
  "Toán",
  "Vật lí",
  "Hóa học",
  "Sinh học",
  "Lịch sử",
  "Địa lí",
  "Giáo dục kinh tế và pháp luật",
  "Tin học",
  "Tiếng Anh",
  "Công nghệ"
];

export const MAX_ASSIGNED_SUBJECTS = 5;

const SUBJECT_ALIAS_MAP = new Map([
  // Toán
  ["toan", "Toán"],
  ["toan_hoc", "Toán"],
  ["math", "Toán"],
  // Vật lí
  ["vat_li", "Vật lí"],
  ["vat_ly", "Vật lí"],
  ["li", "Vật lí"],
  ["ly", "Vật lí"],
  ["physics", "Vật lí"],
  // Hóa học
  ["hoa_hoc", "Hóa học"],
  ["hoa", "Hóa học"],
  ["chemistry", "Hóa học"],
  // Sinh học
  ["sinh_hoc", "Sinh học"],
  ["sinh", "Sinh học"],
  ["biology", "Sinh học"],
  // Lịch sử
  ["lich_su", "Lịch sử"],
  ["su", "Lịch sử"],
  ["history", "Lịch sử"],
  // Địa lí
  ["dia_li", "Địa lí"],
  ["dia_ly", "Địa lí"],
  ["dia", "Địa lí"],
  ["geography", "Địa lí"],
  // Giáo dục kinh tế và pháp luật
  ["giao_duc_kinh_te_va_phap_luat", "Giáo dục kinh tế và pháp luật"],
  ["kinh_te_va_phap_luat", "Giáo dục kinh tế và pháp luật"],
  ["kinh_te_phap_luat", "Giáo dục kinh tế và pháp luật"],
  ["gdktpl", "Giáo dục kinh tế và pháp luật"],
  ["gdkt_pl", "Giáo dục kinh tế và pháp luật"],
  ["ktpl", "Giáo dục kinh tế và pháp luật"],
  ["kt_pl", "Giáo dục kinh tế và pháp luật"],
  ["gdcd", "Giáo dục kinh tế và pháp luật"],
  // Tin học
  ["tin_hoc", "Tin học"],
  ["tin", "Tin học"],
  ["informatics", "Tin học"],
  // Tiếng Anh
  ["tieng_anh", "Tiếng Anh"],
  ["anh", "Tiếng Anh"],
  ["anh_van", "Tiếng Anh"],
  ["ngoai_ngu", "Tiếng Anh"],
  ["english", "Tiếng Anh"],
  // Công nghệ
  ["cong_nghe", "Công nghệ"],
  ["cn", "Công nghệ"],
  ["technology", "Công nghệ"]
]);

function slugifySubjectToken(raw) {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/^(to\s+chuyen\s+mon|to\s+bo\s+mon|bo\s+mon|to|mon)\s+/i, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Maps a single subject string (with or without accents, abbreviations, or "Tổ ..." prefix)
 * to its canonical value in `CANONICAL_THPT_SUBJECTS`, or returns `null` if unrecognized.
 */
export function normalizeSubjectName(raw) {
  const key = slugifySubjectToken(raw);
  if (!key) return null;
  return SUBJECT_ALIAS_MAP.get(key) || null;
}

/**
 * Normalizes a string (comma/semicolon/slash/hyphen separated) or array of subject names
 * into a deduplicated list of canonical THPT subjects (max 5).
 */
export function normalizeSubjectList(input) {
  let parts = [];
  if (Array.isArray(input)) {
    parts = input.flatMap((item) =>
      typeof item === "string" ? item.split(/[,;/|+–-]+/) : []
    );
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];
    const wholeMatch = normalizeSubjectName(trimmed);
    if (wholeMatch) return [wholeMatch];
    parts = trimmed.split(/[,;/|+–-]+/);
  } else {
    return [];
  }

  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const canonical = normalizeSubjectName(part);
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      out.push(canonical);
      if (out.length >= MAX_ASSIGNED_SUBJECTS) break;
    }
  }
  return out;
}

export function getUserAssignedSubjects(userObj) {
  if (!userObj || !Array.isArray(userObj.assigned_subjects)) return [];
  return normalizeSubjectList(userObj.assigned_subjects);
}

export function isTeacherOnlyUser(userObj) {
  return getPrimaryRole(userObj) === "teacher";
}

/**
 * Zero-Trust subject management authorization check:
 * - admin: true for all subjects
 * - teacher (non-admin): true ONLY if subject is in user.assigned_subjects (never falls back to all)
 * - student / unknown: false
 */
export function canUserManageSubject(userObj, subject) {
  const role = getPrimaryRole(userObj);
  if (role === "admin") return true;
  if (role !== "teacher") return false;
  const cleanSub = String(subject || "").trim();
  if (!cleanSub) return false;
  const assigned = getUserAssignedSubjects(userObj);
  return assigned.includes(cleanSub);
}

/**
 * Resolves the primary role of a user document from `roles` array (priority: admin > teacher > student),
 * falling back to legacy singular `role` field.
 */
export function getPrimaryRole(userObj) {
  const rolesArr = Array.isArray(userObj?.roles)
    ? userObj.roles.map((r) => String(r || "").toLowerCase())
    : [];
  if (rolesArr.includes("admin")) return "admin";
  if (rolesArr.includes("teacher")) return "teacher";
  if (rolesArr.includes("student")) return "student";

  const legacy = String(userObj?.role || "student").toLowerCase();
  if (legacy === "admin" || legacy === "teacher" || legacy === "student") return legacy;
  return "student";
}

/**
 * Generates an easy-to-read initial password (uppercase + digits, omitting 0, O, 1, I, l).
 */
export function generateReadablePassword(length = 6) {
  const safeLen = Math.max(6, Math.min(32, Math.floor(Number(length) || 6)));
  let out = "";
  for (let i = 0; i < safeLen; i++) {
    const idx = Math.floor(Math.random() * READABLE_PASSWORD_CHARS.length);
    out += READABLE_PASSWORD_CHARS[idx];
  }
  return out;
}

/**
 * Normalizes Vietnamese or English role text from Excel into "student" or "teacher".
 */
export function normalizeRoleInput(raw) {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (s === "teacher" || s === "giao_vien" || s === "gv" || s === "giaovien") {
    return "teacher";
  }
  return "student";
}

function normalizeHeaderKey(key) {
  return String(key ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function pickField(normMap, aliases) {
  for (const alias of aliases) {
    if (alias in normMap && normMap[alias] !== undefined && normMap[alias] !== null) {
      const val = String(normMap[alias]).trim();
      if (val !== "") return val;
    }
  }
  return "";
}

/**
 * Normalizes and validates raw rows parsed from Excel/CSV for bulk user provisioning.
 */
export function normalizeBulkImportRows(rawRows, existingUsernames = new Set()) {
  const existingSet = new Set(
    Array.from(existingUsernames || []).map((u) => String(u || "").trim().toLowerCase())
  );
  const seenInFile = new Set();
  const rows = [];
  const validRows = [];
  const invalidRows = [];

  (Array.isArray(rawRows) ? rawRows : []).forEach((raw, idx) => {
    const normMap = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        normMap[normalizeHeaderKey(k)] = v;
      }
    }

    const fullName = pickField(normMap, [
      "ho_va_ten",
      "ho_ten",
      "full_name",
      "fullname",
      "ten",
      "ho_va_ten_hoc_sinh"
    ]).slice(0, 120);

    const rawClass = pickField(normMap, [
      "lop_hoac_to",
      "lop",
      "lop_don_vi",
      "to_bo_mon",
      "class_name",
      "class"
    ]);

    const rawUsername = pickField(normMap, [
      "ma_tai_khoan",
      "tai_khoan",
      "ten_dang_nhap",
      "username",
      "ma_hs",
      "ma_gv"
    ]);
    const username = rawUsername.replace(/\s+/g, "").slice(0, 64);
    const usernameLower = username.toLowerCase();

    const rawPassword = pickField(normMap, [
      "mat_khau",
      "mat_khau_khoi_tao",
      "password"
    ]);
    const rawRole = pickField(normMap, ["vai_tro", "nhom_quyen", "role"]);
    const role = normalizeRoleInput(rawRole);

    const rawEmail = pickField(normMap, ["email_tuy_chon", "email"]);
    const email = rawEmail ? rawEmail.slice(0, 254) : usernameLower ? `${usernameLower}@thpt.local` : "";

    const rawSubjects = pickField(normMap, [
      "bo_mon_giang_day",
      "bo_mon",
      "mon_giang_day",
      "mon_phu_trach",
      "mon_hoc",
      "assigned_subjects",
      "subjects",
      "subject"
    ]);

    // Skip completely blank lines in Excel
    if (!fullName && !username && !rawClass && !rawEmail) {
      return;
    }

    const className =
      role === "student"
        ? normalizeClassCode(rawClass)
        : rawClass.replace(/\s+/g, " ").trim().slice(0, 60);

    let assignedSubjects = [];
    if (role === "teacher") {
      assignedSubjects = normalizeSubjectList(rawSubjects);
      if (assignedSubjects.length === 0 && rawClass) {
        assignedSubjects = normalizeSubjectList(rawClass);
      }
    }

    let password = rawPassword;
    let passwordAutoGenerated = false;
    if (!password) {
      password = generateReadablePassword(6);
      passwordAutoGenerated = true;
    }

    const errors = [];
    if (!fullName) errors.push("Thiếu họ và tên");
    if (!username) {
      errors.push("Thiếu mã tài khoản");
    } else if (username.includes("/")) {
      errors.push("Mã tài khoản không hợp lệ");
    } else if (seenInFile.has(usernameLower)) {
      errors.push("Trùng mã tài khoản trong tệp Excel");
    } else if (existingSet.has(usernameLower)) {
      errors.push("Mã tài khoản đã tồn tại trong hệ thống");
    }

    if (password.length < 6) {
      errors.push("Mật khẩu phải có tối thiểu 6 ký tự");
    }

    if (usernameLower) {
      seenInFile.add(usernameLower);
    }

    const item = {
      rowNumber: idx + 2,
      full_name: fullName,
      class_name: className,
      username,
      username_lower: usernameLower,
      password,
      password_auto_generated: passwordAutoGenerated,
      role,
      assigned_subjects: assignedSubjects,
      email,
      valid: errors.length === 0,
      errors
    };

    rows.push(item);
    if (item.valid) validRows.push(item);
    else invalidRows.push(item);
  });

  return { rows, validRows, invalidRows };
}

/**
 * Resolves `correct_count` and `total_questions` safely for both modern and legacy submissions,
 * guaranteeing it never yields undefined/NaN.
 */
export function resolveSubmissionCorrectCounts(sub, fallbackQuestionCount = 0) {
  const hasExplicitTotal =
    sub?.total_questions !== undefined &&
    sub?.total_questions !== null &&
    Number.isFinite(Number(sub.total_questions)) &&
    Number(sub.total_questions) > 0;
  const hasExplicitCorrect =
    sub?.correct_count !== undefined &&
    sub?.correct_count !== null &&
    Number.isFinite(Number(sub.correct_count));

  if (hasExplicitTotal && hasExplicitCorrect) {
    return {
      correctCount: Math.max(0, Math.floor(Number(sub.correct_count))),
      totalQuestions: Math.max(0, Math.floor(Number(sub.total_questions)))
    };
  }

  const reviewArr = Array.isArray(sub?.review) ? sub.review : [];
  const totalFromReview = reviewArr.length;
  const correctFromReview = reviewArr.filter((q) =>
    Boolean(q?.is_correct ?? q?.isCorrect)
  ).length;

  return {
    correctCount: hasExplicitCorrect ? Math.max(0, Math.floor(Number(sub.correct_count))) : correctFromReview,
    totalQuestions: hasExplicitTotal
      ? Math.max(0, Math.floor(Number(sub.total_questions)))
      : totalFromReview || Math.max(0, Math.floor(Number(fallbackQuestionCount) || 0))
  };
}

/**
 * Computes summary stats for a list of submissions.
 */
export function computeScoreboardStats(submissions = []) {
  const list = Array.isArray(submissions) ? submissions : [];
  const total = list.length;
  const scores = list.map((s) => Number(s?.score) || 0);
  const avg =
    total > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / total) * 100) / 100 : 0;
  const max = total > 0 ? Math.max(...scores) : 0;
  const min = total > 0 ? Math.min(...scores) : 0;
  return {
    total_submissions: total,
    avg_score: avg,
    max_score: max,
    min_score: min
  };
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

/**
 * Builds a clean, school-ready Excel row for a submission (never produces "undefined/undefined").
 */
export function buildScoreboardExcelRow(
  sub,
  index,
  userInfo = {},
  fallbackQuestionCount = 0
) {
  const fullName =
    String(sub?.student_name || "").trim() ||
    String(userInfo?.fullName || "").trim() ||
    `Học sinh ${String(sub?.user_id || "").slice(0, 6)}`;
  const username =
    String(sub?.student_username || "").trim() || String(userInfo?.username || "").trim() || "";
  const className =
    String(sub?.student_class || "").trim() || String(userInfo?.className || "").trim() || "";

  const { correctCount, totalQuestions } = resolveSubmissionCorrectCounts(
    sub,
    fallbackQuestionCount
  );
  const bd = sub?.breakdown || {};
  const p1 = bd.multiple_choice ? round2(bd.multiple_choice.earned) : 0;
  const p2 = bd.true_false ? round2(bd.true_false.earned) : 0;
  const p3 = bd.short_answer ? round2(bd.short_answer.earned) : 0;
  const durationMinutes =
    Math.round(((Number(sub?.duration_seconds) || 0) / 60) * 10) / 10;
  const violationCount =
    Number(sub?.violation_count) ||
    (Array.isArray(sub?.violations) ? sub.violations.length : 0);

  let submittedAtText = "";
  if (sub?.created_at) {
    try {
      submittedAtText = new Intl.DateTimeFormat("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour12: false
      }).format(new Date(sub.created_at));
    } catch {
      submittedAtText = String(sub.created_at);
    }
  }

  return {
    STT: index + 1,
    "Mã tài khoản": username,
    "Họ và tên": fullName,
    "Lớp": className,
    "Điểm Phần I": p1,
    "Điểm Phần II": p2,
    "Điểm Phần III": p3,
    "Đúng trọn câu": `${correctCount}/${totalQuestions}`,
    "Tổng điểm (thang 10)": Number.isFinite(Number(sub?.score)) ? Number(sub.score) : 0,
    "Thời gian làm (phút)": durationMinutes,
    "Số vi phạm": violationCount,
    "Thời điểm nộp": submittedAtText
  };
}
