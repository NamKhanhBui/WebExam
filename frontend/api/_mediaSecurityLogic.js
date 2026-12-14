const MAX_SVG_LENGTH = 100_000;

const DANGEROUS_SVG_TAG_RE =
  /<\s*\/?\s*(?:script|iframe|object|embed|foreignobject|link|meta|base|handler|listener|animate|set|animatetransform|animatemotion|discard|audio|video|canvas|applet|form|input|button|textarea|select)\b/i;

const DANGEROUS_EVENT_ATTR_RE = /\bon[a-z0-9_-]+\s*=/i;

const DANGEROUS_URI_RE = /(?:javascript|vbscript)\s*:|data\s*:\s*(?:text\/html|image\/svg\+xml|application\/)/i;

const DANGEROUS_STYLE_RE = /@import\b|expression\s*\(|url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)/i;

const EXTERNAL_USE_HREF_RE = /<\s*use\b[^>]*\b(?:xlink:)?href\s*=\s*['"]?\s*(?!#)/i;

function decodeHtmlEntitiesForScan(input) {
  return String(input || "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

/**
 * Strict client/server SVG sanitizer (browser & Node safe, zero dependencies).
 * Returns trimmed SVG if safe, or empty string if any unsafe construct is detected.
 */
export function sanitizeSvgMarkup(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SVG_LENGTH) return "";

  // Must be a single <svg>...</svg> root element with no trailing markup
  if (!/^<svg(?:\s[^>]*)?>[\s\S]*<\/svg>$/i.test(trimmed)) return "";
  const svgOpenMatches = trimmed.match(/<\s*svg\b/gi) || [];
  const svgCloseMatches = trimmed.match(/<\/\s*svg\s*>/gi) || [];
  if (svgOpenMatches.length !== 1 || svgCloseMatches.length !== 1) return "";

  // Scan both raw and entity-decoded text to prevent numeric/hex entity bypasses
  const decoded = decodeHtmlEntitiesForScan(trimmed);
  const candidates = [trimmed, decoded];

  for (const text of candidates) {
    if (DANGEROUS_SVG_TAG_RE.test(text)) return "";
    if (DANGEROUS_EVENT_ATTR_RE.test(text)) return "";
    if (DANGEROUS_URI_RE.test(text)) return "";
    if (DANGEROUS_STYLE_RE.test(text)) return "";
    if (EXTERNAL_USE_HREF_RE.test(text)) return "";
  }

  return trimmed;
}

/**
 * Verifies image file magic bytes against declared MIME type.
 * Works with Node Buffer or Uint8Array.
 */
export function verifyImageMagicBytes(bytes, declaredContentType) {
  const mime = String(declaredContentType || "").trim().toLowerCase();
  if (!bytes || typeof bytes.length !== "number" || bytes.length < 4) {
    return { ok: false, reason: "EMPTY_OR_TOO_SHORT" };
  }

  if (mime === "image/png") {
    const ok =
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a;
    return ok ? { ok: true } : { ok: false, reason: "INVALID_PNG_SIGNATURE" };
  }

  if (mime === "image/jpeg") {
    const ok = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    return ok ? { ok: true } : { ok: false, reason: "INVALID_JPEG_SIGNATURE" };
  }

  if (mime === "image/gif") {
    const ok =
      bytes.length >= 6 &&
      bytes[0] === 0x47 && // G
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x38 && // 8
      (bytes[4] === 0x37 || bytes[4] === 0x39) && // 7 or 9
      bytes[5] === 0x61; // a
    return ok ? { ok: true } : { ok: false, reason: "INVALID_GIF_SIGNATURE" };
  }

  if (mime === "image/webp") {
    const ok =
      bytes.length >= 12 &&
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50; // P
    return ok ? { ok: true } : { ok: false, reason: "INVALID_WEBP_SIGNATURE" };
  }

  if (mime === "image/svg+xml") {
    const text =
      typeof TextDecoder !== "undefined"
        ? new TextDecoder("utf-8", { fatal: false }).decode(bytes)
        : String(bytes);
    const cleaned = sanitizeSvgMarkup(
      text.replace(/^\uFEFF/, "").replace(/^<\?xml[\s\S]*?\?>\s*/i, "").trim()
    );
    return cleaned ? { ok: true, sanitizedSvg: cleaned } : { ok: false, reason: "UNSAFE_SVG" };
  }

  return { ok: false, reason: "UNSUPPORTED_MIME" };
}

export function isSafeImageUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function sanitizePromptFileName(raw, fallback = "de-thi.pdf") {
  const cleaned = String(raw || "")
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/["'`\\<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}
