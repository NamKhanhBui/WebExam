// Bộ phân tích cú pháp định dạng chữ nội dòng (**in đậm**, <u>gạch chân</u>, lồng nhau **<u>...</u>**)
// An toàn tuyệt đối với công thức LaTeX ($...$, $$...$$, \(...\), \[...\]), chỗ trống ______ và chống XSS.

function skipMathSpan(str, i) {
  const len = str.length;
  // $$...$$
  if (str[i] === "$" && str[i + 1] === "$") {
    const close = str.indexOf("$$", i + 2);
    return close !== -1 ? close + 2 : -1;
  }
  // $...$ (không phải \$ và không xuống dòng)
  if (str[i] === "$" && (i === 0 || str[i - 1] !== "\\")) {
    let j = i + 1;
    while (j < len && str[j] !== "\n") {
      if (str[j] === "$" && str[j - 1] !== "\\") {
        return j + 1;
      }
      j++;
    }
    return -1;
  }
  // \[...\]
  if (str[i] === "\\" && str[i + 1] === "[") {
    const close = str.indexOf("\\]", i + 2);
    return close !== -1 ? close + 2 : -1;
  }
  // \(...\)
  if (str[i] === "\\" && str[i + 1] === "(") {
    const close = str.indexOf("\\)", i + 2);
    return close !== -1 ? close + 2 : -1;
  }
  return -1;
}

function findClosingBold(str, start) {
  const len = str.length;
  let i = start;
  while (i < len) {
    if (str[i] === "\n" && str[i + 1] === "\n") return -1;
    const mathEnd = skipMathSpan(str, i);
    if (mathEnd !== -1) {
      i = mathEnd;
      continue;
    }
    if (str[i] === "*" && str[i + 1] === "*") {
      // Không chấp nhận nội dung rỗng hoặc chỉ gồm khoảng trắng
      const inner = str.slice(start, i);
      if (inner.trim().length > 0) return i;
      return -1;
    }
    i++;
  }
  return -1;
}

function findClosingUnderline(str, start) {
  const len = str.length;
  let i = start;
  while (i < len) {
    if (str[i] === "\n" && str[i + 1] === "\n") return -1;
    const mathEnd = skipMathSpan(str, i);
    if (mathEnd !== -1) {
      i = mathEnd;
      continue;
    }
    if (
      str[i] === "<" &&
      str[i + 1] === "/" &&
      (str[i + 2] === "u" || str[i + 2] === "U") &&
      str[i + 3] === ">"
    ) {
      const inner = str.slice(start, i);
      if (inner.trim().length > 0) return i;
      return -1;
    }
    i++;
  }
  return -1;
}

function pushText(tokens, text) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.value += text;
  } else {
    tokens.push({ type: "text", value: text });
  }
}

function parseTokens(str, activeTypes) {
  const tokens = [];
  const len = str.length;
  let buf = "";
  let i = 0;

  const flush = () => {
    if (buf) {
      pushText(tokens, buf);
      buf = "";
    }
  };

  while (i < len) {
    // Bỏ qua trọn vẹn vùng công thức toán học
    const mathEnd = skipMathSpan(str, i);
    if (mathEnd !== -1) {
      buf += str.slice(i, mathEnd);
      i = mathEnd;
      continue;
    }

    // **bold**
    if (!activeTypes.has("bold") && str[i] === "*" && str[i + 1] === "*") {
      const closeIdx = findClosingBold(str, i + 2);
      if (closeIdx !== -1) {
        flush();
        const inner = str.slice(i + 2, closeIdx);
        const nextActive = new Set(activeTypes);
        nextActive.add("bold");
        tokens.push({
          type: "bold",
          children: parseTokens(inner, nextActive)
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // <u>underline</u>
    if (
      !activeTypes.has("underline") &&
      str[i] === "<" &&
      (str[i + 1] === "u" || str[i + 1] === "U") &&
      str[i + 2] === ">"
    ) {
      const closeIdx = findClosingUnderline(str, i + 3);
      if (closeIdx !== -1) {
        flush();
        const inner = str.slice(i + 3, closeIdx);
        const nextActive = new Set(activeTypes);
        nextActive.add("underline");
        tokens.push({
          type: "underline",
          children: parseTokens(inner, nextActive)
        });
        i = closeIdx + 4;
        continue;
      }
    }

    buf += str[i];
    i++;
  }

  flush();
  return tokens;
}

// Tự động chèn dấu cách bị thiếu do lỗi gõ trong file Word gốc (VD: "The word**<u>fictitious</u>**" -> "The word **<u>fictitious</u>**")
// Không ảnh hưởng tới câu phát âm gạch chân chữ cái trong từ (VD: "c<u>a</u>t")
export function fixGluedStyledWordSpacing(input) {
  if (!input) return "";
  return String(input).replace(
    /(\b(?:the\s+)?(?:word|phrase|term|pronoun|expression))(?=(?:\*\*|<u>)+[A-Za-z])/gi,
    "$1 "
  );
}

export function tokenizeInlineFormatting(input) {
  if (input === null || input === undefined) return [];
  const str = fixGluedStyledWordSpacing(String(input));
  if (!str) return [];
  return parseTokens(str, new Set());
}

export function hasRichFormatting(input) {
  const str = String(input || "");
  if (!str) return false;
  return /[$\\]|\n\||\*\*[^*\n]+?\*\*|<u>[\s\S]+?<\/u>/i.test(str);
}

const FORMAT_PRESETS = {
  bold: { open: "**", close: "**", placeholder: "từ in đậm" },
  underline: { open: "<u>", close: "</u>", placeholder: "từ gạch chân" },
  bold_underline: { open: "**<u>", close: "</u>**", placeholder: "từ in đậm gạch chân" }
};

export function applyInlineFormatToSelection(value, selectionStart, selectionEnd, formatType) {
  const str = String(value ?? "");
  const preset = FORMAT_PRESETS[formatType] || FORMAT_PRESETS.bold;
  const start = Math.max(0, Math.min(Number(selectionStart) || 0, str.length));
  const end = Math.max(start, Math.min(Number(selectionEnd) || start, str.length));
  const selected = str.slice(start, end);

  if (!selected) {
    const next =
      str.slice(0, start) + preset.open + preset.placeholder + preset.close + str.slice(end);
    const nextStart = start + preset.open.length;
    return {
      value: next,
      selectionStart: nextStart,
      selectionEnd: nextStart + preset.placeholder.length
    };
  }

  const { open, close } = preset;

  // Trường hợp 1: Ký hiệu bọc nằm ngay bên ngoài vùng đang chọn -> gỡ định dạng (toggle)
  if (
    start >= open.length &&
    str.slice(start - open.length, start) === open &&
    str.slice(end, end + close.length) === close
  ) {
    const next = str.slice(0, start - open.length) + selected + str.slice(end + close.length);
    return {
      value: next,
      selectionStart: start - open.length,
      selectionEnd: end - open.length
    };
  }

  // Trường hợp 2: Người dùng bôi đen bao gồm cả ký hiệu bọc -> gỡ định dạng
  if (
    selected.length > open.length + close.length &&
    selected.startsWith(open) &&
    selected.endsWith(close)
  ) {
    const unwrapped = selected.slice(open.length, selected.length - close.length);
    const next = str.slice(0, start) + unwrapped + str.slice(end);
    return {
      value: next,
      selectionStart: start,
      selectionEnd: start + unwrapped.length
    };
  }

  // Giữ khoảng trắng đầu/cuối vùng chọn nằm bên ngoài dấu bọc để tránh "** word **"
  const leadMatch = selected.match(/^(\s*)/);
  const trailMatch = selected.match(/(\s*)$/);
  const lead = leadMatch ? leadMatch[1] : "";
  const trail = trailMatch ? trailMatch[1] : "";
  const core = selected.slice(lead.length, selected.length - trail.length);
  if (!core) {
    return { value: str, selectionStart: start, selectionEnd: end };
  }

  const next = str.slice(0, start) + lead + open + core + close + trail + str.slice(end);
  const nextStart = start + lead.length + open.length;
  return {
    value: next,
    selectionStart: nextStart,
    selectionEnd: nextStart + core.length
  };
}
