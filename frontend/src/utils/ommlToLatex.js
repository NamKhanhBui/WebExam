// Chuyển đổi công thức Word Equation (Office Math Markup Language - OMML <m:oMath>) sang LaTeX (KaTeX)

function decodeXmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const UNICODE_MATH_MAP = {
  "−": "-",
  "–": "-",
  "×": " \\times ",
  "⋅": " \\cdot ",
  "·": " \\cdot ",
  "÷": " \\div ",
  "±": " \\pm ",
  "∓": " \\mp ",
  "≤": " \\le ",
  "≥": " \\ge ",
  "≠": " \\ne ",
  "≈": " \\approx ",
  "≡": " \\equiv ",
  "∞": "\\infty ",
  "π": "\\pi ",
  "α": "\\alpha ",
  "β": "\\beta ",
  "γ": "\\gamma ",
  "δ": "\\delta ",
  "Δ": "\\Delta ",
  "θ": "\\theta ",
  "λ": "\\lambda ",
  "μ": "\\mu ",
  "σ": "\\sigma ",
  "φ": "\\varphi ",
  "ω": "\\omega ",
  "Ω": "\\Omega ",
  "→": " \\to ",
  "⇒": " \\Rightarrow ",
  "⇔": " \\Leftrightarrow ",
  "∈": " \\in ",
  "∉": " \\notin ",
  "⊂": " \\subset ",
  "∪": " \\cup ",
  "∩": " \\cap ",
  "∅": "\\emptyset ",
  "∀": "\\forall ",
  "∃": "\\exists ",
  "ℝ": "\\mathbb{R}",
  "ℤ": "\\mathbb{Z}",
  "ℕ": "\\mathbb{N}",
  "ℚ": "\\mathbb{Q}",
  "ℂ": "\\mathbb{C}",
  "∫": "\\int ",
  "∑": "\\sum ",
  "∏": "\\prod ",
  "√": "\\sqrt",
  "°": "^\\circ ",
  "′": "'",
  "″": "''",
  "…": "\\dots "
};

function mapMathText(raw) {
  let out = "";
  for (const ch of raw) {
    out += UNICODE_MATH_MAP[ch] ?? ch;
  }
  return out;
}

// Parse XML fragment thành cây nhẹ gồm { tag, attrs, children, text }
function parseXmlNodes(xml) {
  const root = { tag: "root", attrs: "", children: [], text: "" };
  const stack = [root];
  const tokenRe = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m;

  while ((m = tokenRe.exec(xml)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[5] !== undefined) {
      if (parent.tag === "m:t" || parent.tag === "w:t") {
        parent.text += decodeXmlEntities(m[5]);
      }
      continue;
    }

    const isClose = m[1] === "/";
    const tag = m[2];
    const attrs = m[3] || "";
    const isSelfClosing = m[4] === "/";

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const node = { tag, attrs, children: [], text: "" };
      parent.children.push(node);
      if (!isSelfClosing) {
        stack.push(node);
      }
    }
  }

  return root.children;
}

function getAttr(attrs, name) {
  const re = new RegExp(`${name}="([^"]*)"`);
  const m = String(attrs || "").match(re);
  return m ? decodeXmlEntities(m[1]) : "";
}

function findChild(node, tag) {
  return (node.children || []).find((c) => c.tag === tag) || null;
}

function findChildren(node, tag) {
  return (node.children || []).filter((c) => c.tag === tag);
}

function renderChildren(node) {
  return (node?.children || []).map(renderNode).join("");
}

function renderNode(node) {
  if (!node) return "";
  const tag = node.tag;

  if (tag === "m:t" || tag === "w:t") {
    return mapMathText(node.text || "");
  }

  // Bỏ qua các thẻ thuộc tính định dạng thuần túy
  if (tag.endsWith("Pr") || tag === "w:rPr") {
    return "";
  }

  // Phân số <m:f> -> \frac{num}{den}
  if (tag === "m:f") {
    const num = renderChildren(findChild(node, "m:num")).trim();
    const den = renderChildren(findChild(node, "m:den")).trim();
    return `\\frac{${num}}{${den}}`;
  }

  // Lũy thừa <m:sSup>
  if (tag === "m:sSup") {
    const base = renderChildren(findChild(node, "m:e")).trim();
    const sup = renderChildren(findChild(node, "m:sup")).trim();
    return `${base}^{${sup}}`;
  }

  // Chỉ số dưới <m:sSub>
  if (tag === "m:sSub") {
    const base = renderChildren(findChild(node, "m:e")).trim();
    const sub = renderChildren(findChild(node, "m:sub")).trim();
    return `${base}_{${sub}}`;
  }

  // Chỉ số dưới và trên <m:sSubSup>
  if (tag === "m:sSubSup") {
    const base = renderChildren(findChild(node, "m:e")).trim();
    const sub = renderChildren(findChild(node, "m:sub")).trim();
    const sup = renderChildren(findChild(node, "m:sup")).trim();
    return `${base}_{${sub}}^{${sup}}`;
  }

  // Căn thức <m:rad>
  if (tag === "m:rad") {
    const deg = renderChildren(findChild(node, "m:deg")).trim();
    const expr = renderChildren(findChild(node, "m:e")).trim();
    return deg ? `\\sqrt[${deg}]{${expr}}` : `\\sqrt{${expr}}`;
  }

  // Dấu mũ / vectơ / gạch ngang trên đầu <m:acc>
  if (tag === "m:acc") {
    const pr = findChild(node, "m:accPr");
    const chrNode = pr ? findChild(pr, "m:chr") : null;
    const chr = chrNode ? getAttr(chrNode.attrs, "m:val") : "";
    const expr = renderChildren(findChild(node, "m:e")).trim();
    if (chr === "\u20D7" || chr === "→" || chr === "\u2192") {
      return `\\overrightarrow{${expr}}`;
    }
    if (chr === "\u0304" || chr === "\u0305" || chr === "¯") {
      return `\\overline{${expr}}`;
    }
    if (chr === "\u0302" || chr === "^") {
      return `\\widehat{${expr}}`;
    }
    return `\\overrightarrow{${expr}}`;
  }

  // Gạch ngang trên/dưới <m:bar>
  if (tag === "m:bar") {
    const pr = findChild(node, "m:barPr");
    const posNode = pr ? findChild(pr, "m:pos") : null;
    const pos = posNode ? getAttr(posNode.attrs, "m:val") : "top";
    const expr = renderChildren(findChild(node, "m:e")).trim();
    return pos === "bot" ? `\\underline{${expr}}` : `\\overline{${expr}}`;
  }

  // Tích phân / Tổng / Tích <m:nary>
  if (tag === "m:nary") {
    const pr = findChild(node, "m:naryPr");
    const chrNode = pr ? findChild(pr, "m:chr") : null;
    const chr = chrNode ? getAttr(chrNode.attrs, "m:val") : "∫";
    let op = "\\int";
    if (chr === "∑") op = "\\sum";
    else if (chr === "∏") op = "\\prod";
    else if (chr === "∬") op = "\\iint";
    const sub = renderChildren(findChild(node, "m:sub")).trim();
    const sup = renderChildren(findChild(node, "m:sup")).trim();
    const body = renderChildren(findChild(node, "m:e")).trim();
    return `${op}${sub ? `_{${sub}}` : ""}${sup ? `^{${sup}}` : ""} ${body}`;
  }

  // Hàm số <m:func> (log, ln, sin, cos, lim...)
  if (tag === "m:func") {
    const fname = renderChildren(findChild(node, "m:fName")).trim();
    const expr = renderChildren(findChild(node, "m:e")).trim();
    return `${fname} ${expr}`;
  }

  // Giới hạn dưới <m:limLow> (VD: lim_{x->0})
  if (tag === "m:limLow") {
    const base = renderChildren(findChild(node, "m:e")).trim();
    const lim = renderChildren(findChild(node, "m:lim")).trim();
    return `${base}_{${lim}}`;
  }

  // Giới hạn trên <m:limUpp>
  if (tag === "m:limUpp") {
    const base = renderChildren(findChild(node, "m:e")).trim();
    const lim = renderChildren(findChild(node, "m:lim")).trim();
    return `${base}^{${lim}}`;
  }

  // Dấu ngoặc / Hệ phương trình <m:d>
  if (tag === "m:d") {
    const pr = findChild(node, "m:dPr");
    const begNode = pr ? findChild(pr, "m:begChr") : null;
    const endNode = pr ? findChild(pr, "m:endChr") : null;
    const sepNode = pr ? findChild(pr, "m:sepChr") : null;
    const beg = begNode ? getAttr(begNode.attrs, "m:val") : "(";
    const end = endNode ? getAttr(endNode.attrs, "m:val") : ")";
    const sep = sepNode ? getAttr(sepNode.attrs, "m:val") : "|";

    const elems = findChildren(node, "m:e");
    // Hệ phương trình dạng ngoặc nhọn mở { không có ngoặc đóng chứa <m:m> hoặc <m:eqArr>
    const inner = elems.map((el) => renderChildren(el).trim()).join(` ${sep} `);
    if (beg === "{" && (!end || end === "")) {
      return `\\begin{cases} ${inner} \\end{cases}`;
    }
    const leftTex = beg === "{" ? "\\{" : beg === "" ? "." : beg;
    const rightTex = end === "}" ? "\\}" : end === "" ? "." : end;
    return `\\left${leftTex}${inner}\\right${rightTex}`;
  }

  // Ma trận / Hệ phương trình <m:m> và <m:eqArr>
  if (tag === "m:m") {
    const rows = findChildren(node, "m:mr").map((mr) =>
      findChildren(mr, "m:e")
        .map((e) => renderChildren(e).trim())
        .join(" & ")
    );
    return rows.join(" \\\\ ");
  }

  if (tag === "m:eqArr") {
    const rows = findChildren(node, "m:e").map((e) => renderChildren(e).trim());
    return rows.join(" \\\\ ");
  }

  // Mặc định duyệt các thẻ con (m:oMath, m:r, m:e, m:box...)
  return renderChildren(node);
}

export function convertOmmlToLatex(ommlXml) {
  if (!ommlXml) return "";
  const nodes = parseXmlNodes(ommlXml);
  const latex = nodes
    .map(renderNode)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!latex) return "";
  return `$${latex}$`;
}
