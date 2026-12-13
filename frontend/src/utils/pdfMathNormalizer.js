// Bộ chuẩn hóa ký hiệu toán học từ PDF (font Symbol / MT Extra PUA U+F020..U+F0FF)
// và thuật toán ghép số mũ / chỉ số dưới theo tọa độ baseline để không bị văng sang dòng khác.

const PDF_PUA_SYMBOL_MAP = {
  "\uF020": " ",
  "\uF022": "\\forall ",
  "\uF024": "\\exists ",
  "\uF027": " \\ni ",
  "\uF02A": " \\cdot ",
  "\uF02B": "+",
  "\uF02D": "-",
  "\uF03D": "=",
  "\uF044": "\\Delta ",
  "\uF047": "\\Gamma ",
  "\uF04C": "\\Lambda ",
  "\uF050": "\\Pi ",
  "\uF051": "\\Theta ",
  "\uF053": "\\Sigma ",
  "\uF057": "\\Omega ",
  "\uF059": "\\Psi ",
  "\uF05C": "\\therefore ",
  "\uF05E": "\\perp ",
  "\uF061": "\\alpha ",
  "\uF062": "\\beta ",
  "\uF063": "\\chi ",
  "\uF064": "\\delta ",
  "\uF065": "\\varepsilon ",
  "\uF066": "\\varphi ",
  "\uF067": "\\gamma ",
  "\uF068": "\\eta ",
  "\uF069": "\\iota ",
  "\uF06B": "\\kappa ",
  "\uF06C": "\\lambda ",
  "\uF06D": "\\mu ",
  "\uF06E": "\\nu ",
  "\uF070": "\\pi ",
  "\uF071": "\\theta ",
  "\uF072": "\\rho ",
  "\uF073": "\\sigma ",
  "\uF074": "\\tau ",
  "\uF075": "\\upsilon ",
  "\uF077": "\\omega ",
  "\uF078": "\\xi ",
  "\uF079": "\\psi ",
  "\uF07A": "\\zeta ",
  "\uF0A2": "'",
  "\uF0A3": " \\le ",
  "\uF0A5": "\\infty ",
  "\uF0AB": " \\leftrightarrow ",
  "\uF0AC": " \\leftarrow ",
  "\uF0AE": " \\to ",
  "\uF0B0": "^{\\circ}",
  "\uF0B1": " \\pm ",
  "\uF0B2": "''",
  "\uF0B3": " \\ge ",
  "\uF0B4": " \\times ",
  "\uF0B5": " \\propto ",
  "\uF0B6": "\\partial ",
  "\uF0B7": " \\cdot ",
  "\uF0B8": " \\div ",
  "\uF0B9": " \\ne ",
  "\uF0BA": " \\equiv ",
  "\uF0BB": " \\approx ",
  "\uF0BC": "\\ldots ",
  "\uF0C6": "\\emptyset ",
  "\uF0C7": " \\cap ",
  "\uF0C8": " \\cup ",
  "\uF0C9": " \\supset ",
  "\uF0CA": " \\supseteq ",
  "\uF0CB": " \\not\\subset ",
  "\uF0CC": " \\subset ",
  "\uF0CD": " \\subseteq ",
  "\uF0CE": " \\in ",
  "\uF0CF": " \\notin ",
  "\uF0D0": "\\angle ",
  "\uF0D1": "\\nabla ",
  "\uF0D5": "\\prod ",
  "\uF0D6": "\\sqrt",
  "\uF0D7": " \\cdot ",
  "\uF0D9": " \\wedge ",
  "\uF0DA": " \\vee ",
  "\uF0DB": " \\Leftrightarrow ",
  "\uF0DC": " \\Leftarrow ",
  "\uF0DE": " \\Rightarrow ",
  "\uF0E5": "\\sum ",
  "\uF0F2": "\\int "
};

const PUA_SYMBOL_RE = /[\uF020-\uF0FF]/g;

/**
 * Chuyển đổi ký tự Private Use Area của font Symbol / MT Extra sang LaTeX / ký hiệu chuẩn.
 */
export function normalizePdfSymbolText(raw) {
  if (!raw || typeof raw !== "string") return "";
  if (!/[\uF020-\uF0FF]/.test(raw)) return raw;
  return raw.replace(PUA_SYMBOL_RE, (ch) => PDF_PUA_SYMBOL_MAP[ch] ?? ch);
}

function canAttachScriptTo(baseStr) {
  const t = String(baseStr || "").trim();
  if (!t) return false;
  // Gắn số mũ/chỉ số vào biến, số, ngoặc đóng hoặc ký hiệu LaTeX (VD: x, 10, ), \pi, log)
  return /[a-zA-Z0-9)\]}]$/.test(t);
}

function looksLikeScriptText(scriptStr) {
  const t = String(scriptStr || "").trim();
  if (!t || t.length > 14) return false;
  // Không ghép tiêu đề câu hỏi / phương án
  if (/^(?:Câu|Question|[A-D]\.|[a-d]\))/i.test(t)) return false;
  return /^[0-9a-zA-Z+\-−–.,\\^_{}()'°]+$/.test(t);
}

/**
 * Ghép các mảnh số mũ (superscript) và chỉ số dưới (subscript) bị lệch tọa độ Y nhỏ
 * ngay sát sau biến/số trong PDF (VD: y = x^3 - 3x^2 + 2, u_n, 10^{-6}) để không bị văng sang dòng khác.
 */
export function mergePdfSuperscriptsAndSubscripts(rawItems = []) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return [];

  // Chuẩn hóa ký tự Symbol PUA trước
  const items = rawItems.map((it) => ({
    ...it,
    str: normalizePdfSymbolText(it.str || "")
  }));

  // Ước lượng cỡ chữ cơ bản (median fontSize) của trang
  const sizes = items
    .map((it) => Number(it.fontSize) || 10)
    .filter((s) => s > 0)
    .sort((a, b) => a - b);
  const medianFont = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 11;

  const consumed = new Set();

  for (let i = 0; i < items.length; i++) {
    const cand = items[i];
    if (consumed.has(i)) continue;
    const candFont = Number(cand.fontSize) || medianFont;
    const candText = String(cand.str || "").trim();
    if (!looksLikeScriptText(candText)) continue;

    // Tìm token gốc gần nhất ngay bên trái có font lớn hơn rõ rệt và lệch Y đúng ngưỡng số mũ / chỉ số
    let bestIdx = -1;
    let bestDist = Infinity;
    let scriptKind = null; // "sup" | "sub"

    for (let j = 0; j < items.length; j++) {
      if (i === j || consumed.has(j)) continue;
      const base = items[j];
      const baseFont = Number(base.fontSize) || medianFont;
      if (candFont >= baseFont * 0.88) continue;
      if (!canAttachScriptTo(base.str)) continue;

      const baseEnd = (Number(base.x) || 0) + (Number(base.w) || 0);
      const dx = (Number(cand.x) || 0) - baseEnd;
      if (dx < -2.5 || dx > Math.max(baseFont * 0.9, 9)) continue;

      const dy = (Number(cand.y) || 0) - (Number(base.y) || 0);
      // PDF trục Y hướng lên trên: số mũ có dy > 0 (+2..+7.5pt), chỉ số dưới có dy < 0 (-5.8..-1.4pt)
      let kind = null;
      if (dy >= 1.8 && dy <= Math.max(baseFont * 0.72, 7.8)) {
        kind = "sup";
      } else if (dy <= -1.4 && dy >= -Math.max(baseFont * 0.55, 6.0)) {
        kind = "sub";
      }
      if (!kind) continue;

      const dist = Math.abs(dx) + Math.abs(dy) * 0.2;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = j;
        scriptKind = kind;
      }
    }

    if (bestIdx !== -1 && scriptKind) {
      const base = items[bestIdx];
      const cleanScript = candText.replace(/−/g, "-");
      const wrapped =
        scriptKind === "sup"
          ? cleanScript.length === 1
            ? `^${cleanScript}`
            : `^{${cleanScript}}`
          : cleanScript.length === 1
          ? `_${cleanScript}`
          : `_{${cleanScript}}`;
      base.str = `${base.str}${wrapped}`;
      base.w = Math.max(
        Number(base.w) || 0,
        (Number(cand.x) || 0) + (Number(cand.w) || 0) - (Number(base.x) || 0)
      );
      consumed.add(i);
    }
  }

  return items.filter((_, idx) => !consumed.has(idx));
}

/**
 * Phát hiện dấu hiệu tệp PDF chứa công thức MathType 2D phức tạp bị vỡ lớp text
 * (VD: nhiều ký tự lỗi font \uFFFD, nhiều dòng rác ngắn do phân số/tích phân tách tầng).
 */
export function detectComplexMathTypePdf(lines = [], { puaCount = 0 } = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return false;
  let brokenCharCount = 0;
  let isolatedMathFragments = 0;

  for (const raw of lines) {
    const s = String(raw || "").trim();
    if (!s) continue;
    const brokenMatches = s.match(/\uFFFD/g);
    if (brokenMatches) brokenCharCount += brokenMatches.length;

    // Dòng ngắn chỉ gồm 1-6 ký tự số/biến bị rơi rời từ tử số/mẫu số hoặc cận tích phân
    if (
      s.length <= 6 &&
      /^(?:[0-9+\-xytabncπ∞]+|[0-9]+\s+[0-9]+)$/i.test(s) &&
      !/^(?:[A-D]\.|[a-d]\))/.test(s)
    ) {
      isolatedMathFragments++;
    }
  }

  return brokenCharCount >= 3 || (puaCount >= 6 && isolatedMathFragments >= 4) || isolatedMathFragments >= 10;
}
