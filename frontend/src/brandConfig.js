/**
 * White-Label Branding configuration (Layer 1: Vite env defaults + Layer 2: Firestore override).
 */

export const BRAND_STORAGE_KEY = "webexam_school_brand_v1";

export const BRAND_ACCENT_PRESETS = [
  { hue: 258, name: "Xanh Cobalt", code: "258" },
  { hue: 152, name: "Xanh Lá Sư phạm", code: "152" },
  { hue: 25, name: "Đỏ Đô Truyền thống", code: "25" },
  { hue: 285, name: "Tím Học thuật", code: "285" },
  { hue: 200, name: "Xanh Cổ vịt", code: "200" }
];

function parseEnvHue(raw, fallback = 258) {
  const n = Number(raw);
  if (!Number.isFinite(n) || raw === "" || raw === undefined || raw === null) return fallback;
  return Math.max(0, Math.min(360, Math.round(n)));
}

function parseEnvBool(raw, fallback = true) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === "false" || s === "0" || s === "no") return false;
  if (s === "true" || s === "1" || s === "yes") return true;
  return fallback;
}

const env = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : {};

export const DEFAULT_BRAND_CONFIG = {
  schoolName: String(env.VITE_SCHOOL_NAME || "Hệ thống Thi THPT 2018").trim(),
  shortName: String(env.VITE_SCHOOL_SHORT_NAME || "Thi THPT 2018").trim(),
  logoUrl: String(env.VITE_SCHOOL_LOGO_URL || "").trim(),
  accentHue: parseEnvHue(env.VITE_SCHOOL_ACCENT_HUE, 258),
  academicYear: String(env.VITE_ACADEMIC_YEAR || "2026 - 2027").trim(),
  supportContact: String(env.VITE_SUPPORT_CONTACT || "").trim(),
  allowSelfRegister: parseEnvBool(env.VITE_ALLOW_SELF_REGISTER, true),
  classList: []
};

/**
 * Normalizes a class list from either an array or a comma/newline-separated string:
 * trims, uppercases, deduplicates, and caps at 200 entries.
 */
export function normalizeClassList(input) {
  const rawItems = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,;\n]+/)
      : [];

  const seen = new Set();
  const out = [];
  for (const item of rawItems) {
    const clean = String(item ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase()
      .slice(0, 32);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 200) break;
  }
  return out;
}

export function normalizeBrandConfig(raw, fallback = DEFAULT_BRAND_CONFIG) {
  const src = raw && typeof raw === "object" ? raw : {};
  const hueVal =
    src.accentHue !== undefined && src.accentHue !== null && src.accentHue !== ""
      ? parseEnvHue(src.accentHue, fallback.accentHue)
      : fallback.accentHue;

  return {
    schoolName: String(src.schoolName ?? fallback.schoolName).trim() || fallback.schoolName,
    shortName: String(src.shortName ?? fallback.shortName).trim() || fallback.shortName,
    logoUrl: typeof src.logoUrl === "string" ? src.logoUrl.trim() : fallback.logoUrl,
    accentHue: hueVal,
    academicYear: String(src.academicYear ?? fallback.academicYear).trim() || fallback.academicYear,
    supportContact:
      typeof src.supportContact === "string" ? src.supportContact.trim() : fallback.supportContact,
    allowSelfRegister:
      typeof src.allowSelfRegister === "boolean"
        ? src.allowSelfRegister
        : fallback.allowSelfRegister,
    classList: Array.isArray(src.classList)
      ? normalizeClassList(src.classList)
      : fallback.classList
  };
}

export function readCachedBrand() {
  try {
    const raw = window.localStorage.getItem(BRAND_STORAGE_KEY);
    if (!raw) return DEFAULT_BRAND_CONFIG;
    return normalizeBrandConfig(JSON.parse(raw), DEFAULT_BRAND_CONFIG);
  } catch {
    return DEFAULT_BRAND_CONFIG;
  }
}

export function writeCachedBrand(brand) {
  try {
    window.localStorage.setItem(BRAND_STORAGE_KEY, JSON.stringify(brand));
  } catch {
    // ignore storage quota errors
  }
}

let defaultFaviconHref = null;

export function applyBrandToDocument(brand) {
  if (typeof document === "undefined" || !brand) return;

  // 1. Apply OKLCH brand hue CSS variable
  document.documentElement.style.setProperty("--brand-hue", String(brand.accentHue ?? 258));

  // 2. Sync favicon if logoUrl is provided
  const existingLink = document.querySelector('link[rel="icon"]');
  if (defaultFaviconHref === null && existingLink) {
    defaultFaviconHref = existingLink.getAttribute("href") || "";
  }
  if (brand.logoUrl) {
    let link = existingLink;
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = brand.logoUrl;
  } else if (existingLink && defaultFaviconHref) {
    existingLink.href = defaultFaviconHref;
  }
}
