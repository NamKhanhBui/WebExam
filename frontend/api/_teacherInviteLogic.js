import crypto from "node:crypto";
import { normalizeSubjectName } from "./_bulkAndScoreboardLogic.js";

const READABLE_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const AUTO_INVITE_SUFFIX_LENGTH = 6;
export const MIN_CUSTOM_INVITE_CODE_LENGTH = 6;
export const MAX_INVITE_CODE_LENGTH = 32;

export function normalizeInviteCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function generateSchoolSlug(schoolName) {
  const ascii = String(schoolName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "D")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .trim();

  if (!ascii) return "THPT";

  const words = ascii.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    return words[0].slice(0, 8);
  }

  // Keep THPT prefix + initials/short token of remaining words, e.g. "THPT Nguyen Khanh Binh" -> "THPTNKB"
  if (words[0] === "THPT" && words.length >= 2) {
    const rest = words
      .slice(1)
      .map((w) => (w.length <= 3 ? w : w[0]))
      .join("")
      .slice(0, 6);
    return `THPT${rest}`;
  }

  return words
    .map((w) => w[0])
    .join("")
    .slice(0, 8);
}

export function generateInviteCode(schoolName = "") {
  const slug = generateSchoolSlug(schoolName);
  let suffix = "";
  for (let i = 0; i < AUTO_INVITE_SUFFIX_LENGTH; i++) {
    suffix += READABLE_CODE_CHARS[crypto.randomInt(0, READABLE_CODE_CHARS.length)];
  }
  return normalizeInviteCode(`GV-${slug}-${suffix}`);
}

export function validateCustomInviteCode(rawCode) {
  const code = normalizeInviteCode(rawCode);
  if (code.length < MIN_CUSTOM_INVITE_CODE_LENGTH || code.length > MAX_INVITE_CODE_LENGTH) {
    return {
      ok: false,
      code,
      message: `Mã mời phải dài từ ${MIN_CUSTOM_INVITE_CODE_LENGTH} đến ${MAX_INVITE_CODE_LENGTH} ký tự (chỉ gồm chữ cái không dấu, số và dấu gạch ngang).`
    };
  }
  return { ok: true, code };
}

export function validateInviteCodeRecord(record, nowMs = Date.now()) {
  if (!record || typeof record !== "object") {
    return {
      ok: false,
      code: "INVITE_NOT_FOUND",
      message: "Mã mời giáo viên không tồn tại. Kiểm tra lại mã do nhà trường cấp."
    };
  }

  if (record.active === false) {
    return {
      ok: false,
      code: "INVITE_INACTIVE",
      message: "Mã mời giáo viên này đã bị Quản trị viên tạm khóa."
    };
  }

  if (record.expires_at) {
    const expMs = Date.parse(String(record.expires_at));
    if (Number.isFinite(expMs) && nowMs > expMs) {
      return {
        ok: false,
        code: "INVITE_EXPIRED",
        message: "Mã mời giáo viên này đã hết hạn sử dụng. Liên hệ Quản trị viên để nhận mã mới."
      };
    }
  }

  const maxUses = Number(record.max_uses || 0);
  const usedCount = Number(record.used_count || 0);
  if (maxUses > 0 && usedCount >= maxUses) {
    return {
      ok: false,
      code: "INVITE_EXHAUSTED",
      message: "Mã mời giáo viên này đã hết lượt đăng ký. Liên hệ Quản trị viên để cấp mã mới."
    };
  }

  return { ok: true };
}

export function validateTeacherRegistrationPayload(body = {}) {
  const full_name = String(body.full_name || "").trim().slice(0, 120);
  const username = String(body.username || "").replace(/\s+/g, "").trim();
  const usernameLower = username.toLowerCase();
  const email = String(body.email || "").trim().slice(0, 254);
  const password = String(body.password || "");
  const invite_code = normalizeInviteCode(body.invite_code);
  const subject = normalizeSubjectName(body.subject);

  if (!full_name || full_name.length < 2) {
    return { ok: false, message: "Nhập họ và tên giáo viên (tối thiểu 2 ký tự)." };
  }

  if (!subject) {
    return { ok: false, message: "Chọn môn học giảng dạy hợp lệ trong danh mục THPT." };
  }

  if (!username || username.length < 3 || username.length > 40 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      message: "Tên đăng nhập từ 3–40 ký tự, chỉ gồm chữ cái không dấu, chữ số và ký tự . _ -"
    };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: "Nhập địa chỉ email hợp lệ." };
  }

  if (password.length < 6) {
    return { ok: false, message: "Mật khẩu cần tối thiểu 6 ký tự." };
  }

  if (!invite_code || invite_code.length < 4) {
    return { ok: false, message: "Nhập mã mời giáo viên do nhà trường cấp." };
  }

  return {
    ok: true,
    data: {
      full_name,
      subject,
      username,
      usernameLower,
      email,
      password,
      invite_code
    }
  };
}
