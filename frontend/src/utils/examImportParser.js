// Bộ phân tích cú pháp đề thi đa định dạng (Word .docx & PDF .pdf) chuẩn GDPT 2018
// Hỗ trợ 3 phần (Phần I: A-D, Phần II: Đúng/Sai a-d, Phần III: Trả lời ngắn)
// Nhận diện mọi kiểu đáp án: dấu *, highlight/tô nền, gạch chân, màu chữ, in đậm chọn lọc,
// dòng "Đáp án:", bảng đáp án riêng cuối đề, và phần lời giải chi tiết.

export const STYLE_MARKERS = {
  HL_START: "⟦HL⟧",
  HL_END: "⟦/HL⟧",
  UL_START: "⟦UL⟧",
  UL_END: "⟦/UL⟧",
  CLR_START: "⟦CLR⟧",
  CLR_END: "⟦/CLR⟧",
  B_START: "⟦B⟧",
  B_END: "⟦/B⟧"
};

const ANY_MARKER_RE = /⟦\/?(?:HL|UL|CLR|B)⟧|⟦IMG(?:_UNSUPPORTED)?:[^⟧]+⟧|⟦IMG_CHART⟧|⟦MATH_WARN⟧/g;
const IMG_TOKEN_RE = /⟦IMG:([^⟧]+)⟧/g;
const IMG_UNSUPPORTED_TOKEN_RE = /⟦IMG_UNSUPPORTED:([^⟧]+)⟧/g;
const IMG_CHART_MARKER = "⟦IMG_CHART⟧";
const MATH_WARN_MARKER = "⟦MATH_WARN⟧";

export function stripStyleMarkers(input) {
  if (!input) return "";
  return String(input)
    .replace(ANY_MARKER_RE, "")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// Chuyển ⟦B⟧ và ⟦UL⟧ từ tệp Word/PDF thành cú pháp **in đậm** và <u>gạch chân</u> để hiển thị cho học sinh
// (loại bỏ HL/CLR/IMG/MATH_WARN và đẩy khoảng trắng thừa ra ngoài dấu định dạng)
export function preserveInlineStyleMarkers(input) {
  if (!input) return "";
  const cleaned = String(input)
    .replace(/⟦\/?(?:HL|CLR)⟧|⟦IMG(?:_UNSUPPORTED)?:[^⟧]+⟧|⟦IMG_CHART⟧|⟦MATH_WARN⟧/g, "")
    .replace(/\u00A0/g, " ");

  if (!cleaned.includes("⟦B⟧") && !cleaned.includes("⟦UL⟧")) {
    return cleaned.replace(/[ \t]+/g, " ").trim();
  }

  const normalized = coalesceAdjacentStyleMarkers(cleaned);
  const parts = normalized.split(/(⟦\/?(?:B|UL)⟧)/g);
  const runs = [];
  let boldDepth = 0;
  let ulDepth = 0;

  for (const part of parts) {
    if (!part) continue;
    if (part === "⟦B⟧") {
      boldDepth++;
    } else if (part === "⟦/B⟧") {
      boldDepth = Math.max(0, boldDepth - 1);
    } else if (part === "⟦UL⟧") {
      ulDepth++;
    } else if (part === "⟦/UL⟧") {
      ulDepth = Math.max(0, ulDepth - 1);
    } else {
      const bold = boldDepth > 0;
      const ul = ulDepth > 0;
      const last = runs[runs.length - 1];
      if (last && last.bold === bold && last.ul === ul) {
        last.text += part;
      } else {
        runs.push({ text: part, bold, ul });
      }
    }
  }

  // Gộp khoảng trắng đơn giữa 2 đoạn cùng kiểu định dạng (VD: "Whether" + " " + "heavier" đều đậm+gạch chân)
  const merged = [];
  for (let i = 0; i < runs.length; i++) {
    const cur = runs[i];
    const prev = merged[merged.length - 1];
    const next = runs[i + 1];
    if (
      prev &&
      next &&
      (prev.bold || prev.ul) &&
      prev.bold === next.bold &&
      prev.ul === next.ul &&
      !cur.bold &&
      !cur.ul &&
      /^[ \t]+$/.test(cur.text)
    ) {
      prev.text += cur.text + next.text;
      i++;
      continue;
    }
    if (prev && prev.bold === cur.bold && prev.ul === cur.ul) {
      prev.text += cur.text;
    } else {
      merged.push({ ...cur });
    }
  }

  let out = "";
  for (const seg of merged) {
    if (!seg.bold && !seg.ul) {
      out += seg.text;
      continue;
    }
    const leadMatch = seg.text.match(/^([ \t]*)/);
    const trailMatch = seg.text.match(/([ \t]*)$/);
    const lead = leadMatch ? leadMatch[1] : "";
    const trail = trailMatch ? trailMatch[1] : "";
    const core = seg.text.slice(lead.length, seg.text.length - trail.length);
    if (!core) {
      out += seg.text;
      continue;
    }
    let wrapped = core;
    if (seg.bold && seg.ul) {
      wrapped = `**<u>${core}</u>**`;
    } else if (seg.bold) {
      wrapped = `**${core}**`;
    } else if (seg.ul) {
      wrapped = `<u>${core}</u>`;
    }
    out += `${lead}${wrapped}${trail}`;
  }

  return out
    .replace(
      /(\b(?:the\s+)?(?:word|phrase|term|pronoun|expression))(?=(?:\*\*|<u>)+[A-Za-z])/gi,
      "$1 "
    )
    .replace(/[ \t]+/g, " ")
    .trim();
}

// Tách bỏ tiền tố "Question 6." / "Câu 1:" khỏi rawLine mà vẫn bảo toàn ⟦B⟧ / ⟦UL⟧ ở phần nội dung phía sau
function extractQuestionRemainderKeepingStyles(rawLine, cleanRemainder) {
  if (!cleanRemainder) return "";
  const s = String(rawLine || "");
  if (!s.includes("⟦B⟧") && !s.includes("⟦UL⟧")) {
    return cleanRemainder;
  }
  const TAGS = "(?:⟦\\/?(?:HL|UL|CLR|B)⟧)*";
  const prefixRe = new RegExp(
    `^\\s*${TAGS}(?:(?:C(?:â|a)u|Question|B(?:à|a)i)${TAGS}\\s*${TAGS}\\d{1,3}${TAGS}(?:\\s*\\([^)]*\\))?${TAGS}\\s*[:.]?${TAGS}\\s*|\\d{1,3}${TAGS}[\\.\\)]${TAGS}\\s+)`,
    "i"
  );
  const m = s.match(prefixRe);
  if (!m) return preserveInlineStyleMarkers(rawLine);

  const prefix = m[0];
  let rest = s.slice(prefix.length);

  // Bảo toàn các thẻ ⟦B⟧ / ⟦UL⟧ được mở trong phần prefix nhưng chưa đóng trước khi sang phần nội dung
  const openStack = [];
  const tagRe = /⟦(\/?)(B|UL)⟧/g;
  let tm;
  while ((tm = tagRe.exec(prefix)) !== null) {
    if (tm[1] !== "/") {
      openStack.push(tm[2]);
    } else {
      const idx = openStack.lastIndexOf(tm[2]);
      if (idx !== -1) openStack.splice(idx, 1);
    }
  }
  if (openStack.length > 0) {
    rest = openStack.map((t) => `⟦${t}⟧`).join("") + rest;
  }
  return preserveInlineStyleMarkers(rest);
}

// Gộp các run style liền kề bị Word (w:rsidR) hoặc PDF tách nhỏ (VD: ⟦B⟧A⟦/B⟧⟦B⟧.⟦/B⟧ -> ⟦B⟧A.⟦/B⟧)
// Không gộp qua khoảng trống >= 2 dấu cách để bảo toàn ranh giới giữa các phương án A/B/C/D cùng dòng
export function coalesceAdjacentStyleMarkers(line) {
  if (!line || !line.includes("⟦")) return line;
  let out = String(line);
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/⟦\/(HL|UL|CLR|B)⟧( ?)⟦\1⟧/g, "$2");
  }
  return out;
}

function normalizeShortNumeric(val) {
  const cleaned = stripStyleMarkers(val).replace(/\$/g, "").trim();
  if (!cleaned) return "";
  // Ghép các chữ số bị ngắt dòng trong ô bảng Word (VD: "199\n0" -> "1990")
  const digitsJoined = cleaned.replace(/(?<=\d)\s+(?=\d)/g, "");
  // Cho phép kèm đơn vị đo phía sau trong bảng Đáp số Vật lí/Hóa/Toán (VD: "0,04 s", "0,8 m", "144 cm/s", "0,48 μm", "79,2 km")
  const m = digitsJoined.match(
    /^(-?[0-9]+(?:[.,][0-9]+)?)(?:\s*(?:[a-zA-ZµμΩ°%À-ỹ]+(?:\/[a-zA-ZµμΩ°%À-ỹ0-9^]+)*))?\.?$/
  );
  if (m && m[1].length <= 4) {
    return m[1];
  }
  return "";
}

function detectSectionHeader(cleanLine) {
  const line = cleanLine.trim();
  if (
    /^PH(?:Ầ|A)N\s*(?:I|1)\b(?![IV0-9])/i.test(line) ||
    /^(?:I|1)[\.\)]\s*TR(?:Ắ|A)C\s+NGHI(?:Ệ|E)M\s+NHI(?:Ề|E)U\s+PH(?:Ư|U)(?:Ơ|O)NG\s+(?:Á|A)N/i.test(line)
  ) {
    return "multiple_choice";
  }
  if (
    /^PH(?:Ầ|A)N\s*(?:II|2)\b(?![I0-9])/i.test(line) ||
    /^(?:II|2)[\.\)]\s*TR(?:Ắ|A)C\s+NGHI(?:Ệ|E)M\s+(?:Đ|D)(?:Ú|U)NG\s*[\/\-]?\s*SAI/i.test(line)
  ) {
    return "true_false";
  }
  if (
    /^PH(?:Ầ|A)N\s*(?:III|3)\b/i.test(line) ||
    /^(?:III|3)[\.\)]\s*TR(?:Ắ|A)C\s+NGHI(?:Ệ|E)M\s+TR(?:Ả|A)\s+L(?:Ờ|O)I\s+NG(?:Ắ|A)N/i.test(line)
  ) {
    return "short_answer";
  }
  return null;
}

function detectDetailedSolutionSection(cleanLine) {
  const line = cleanLine.trim();
  if (line.length > 85) return null;
  if (
    /^(?:[IVX\d]+[\.\)]\s*)?(?:LỜI\s+GIẢI(?:\s+CHI\s+TIẾT|\s+THAM\s+KHẢO)?|HƯỚNG\s+DẪN\s+GIẢI(?:\s+CHI\s+TIẾT)?|GIẢI\s+CHI\s+TIẾT)(?:\s*[:.\-–—]|\s+PH(?:Ầ|A)N\b|$)/i.test(
      line
    )
  ) {
    if (/PH(?:Ầ|A)N\s*(?:III|3)\b|TR(?:Ả|A)\s+L(?:Ờ|O)I\s+NG(?:Ắ|A)N/i.test(line)) {
      return { isSolutionHeading: true, part: "short_answer" };
    }
    if (/PH(?:Ầ|A)N\s*(?:II|2)\b(?![I0-9])|(?:Đ|D)(?:Ú|U)NG\s*[,\/\-]?\s*SAI/i.test(line)) {
      return { isSolutionHeading: true, part: "true_false" };
    }
    if (/PH(?:Ầ|A)N\s*(?:I|1)\b(?![IV0-9])|NHI(?:Ề|E)U\s+(?:PH(?:Ư|U)(?:Ơ|O)NG\s+(?:Á|A)N|L(?:Ự|U)A\s+CH(?:Ọ|O)N)/i.test(line)) {
      return { isSolutionHeading: true, part: "multiple_choice" };
    }
    if (/^(?:[IVX\d]+[\.\)]\s*)?(?:LỜI\s+GIẢI(?:\s+CHI\s+TIẾT|\s+THAM\s+KHẢO)?|HƯỚNG\s+DẪN\s+GIẢI(?:\s+CHI\s+TIẾT)?|GIẢI\s+CHI\s+TIẾT)\s*[:.]?$/i.test(line)) {
      return { isSolutionHeading: true, part: null };
    }
  }
  return null;
}

function isAnswerKeySectionHeading(cleanLine) {
  const t = cleanLine.trim();
  if (t.length > 100) return false;
  return /^(?:(?:[IVX\d]+[\.\)]\s*)?B(?:Ả|A)NG\s+(?:Đ|D)(?:Á|A)P\s+(?:Á|A)N(?:\s+NHANH|\s+CHÍNH\s+THỨC|\s+THAM\s+KHẢO)?|(?:Đ|D)(?:Á|A)P\s+(?:Á|A)N(?:\s+V(?:À|A)\s+(?:HƯỚNG\s+DẪN\s+GIẢI|LỜI\s+GIẢI)(?:\s+CHI\s+TIẾT|\s+THAM\s+KHẢO)?|\s+CHI\s+TIẾT|\s+CHÍNH\s+THỨC|\s+THAM\s+KHẢO|\s+NHANH)?|HƯỚNG\s+DẪN\s+(?:CHẤM|GIẢI(?:\s+CHI\s+TIẾT)?)|(?:[IVX\d]+[\.\)]\s*)?(?:LỜI\s+GIẢI(?:\s+CHI\s+TIẾT|\s+THAM\s+KHẢO)?|GIẢI\s+CHI\s+TIẾT(?:\s+PH(?:Ầ|A)N\s+[IVX0-9]+.*)?))\s*[:.]?$/i.test(
    t
  );
}

function isNoiseFooterLine(cleanLine) {
  const t = cleanLine.trim();
  if (!t) return true;
  if (/^[-–—_=\s]*(?:H(?:Ế|E)T|THE\s+END)[-–—_=\s]*$/i.test(t)) return true;
  if (/^Trang\s+\d+\s*(?:\/\s*\d+)?(?:\s*[-–—]\s*M(?:ã|a)\s+(?:đ|d)(?:ề|e).*)?$/i.test(t)) return true;
  if (/^(?:[•\-–]\s*)?(?:Thí\s+sinh\s+không\s+được\s+sử\s+dụng\s+tài\s+liệu|Giám\s+thị\s+không\s+giải\s+thích\s+gì\s+thêm)\s*[;.]?$/i.test(t)) {
    return true;
  }
  if (/^(?:https?:\/\/)?(?:www\.)?thuvienhoclieu\.com$/i.test(t)) return true;
  return false;
}

// Nhận diện dòng mở đầu một đoạn văn đọc hiểu / bài điền từ / quảng cáo / tờ rơi (Tiếng Anh & Tiếng Việt)
function parsePassageIntro(cleanLine) {
  const t = cleanLine.trim();
  const isEnglishIntro =
    /^Read\s+the\s+(?:following\s+)?(?:passage|advertisement|announcement|leaflet|flyer|article|text|letter|email|blog|notice|extract|brochure|story|review|report)\b/i.test(
      t
    );
  const isVietnameseIntro =
    /^(?:Đọc\s+(?:đoạn\s+văn|văn\s+bản|bài\s+đọc|thông\s+tin|ngữ\s+liệu)|Dựa\s+vào\s+(?:đoạn\s+văn|thông\s+tin|ngữ\s+liệu))\s+sau/i.test(
      t
    );
  if (!isEnglishIntro && !isVietnameseIntro) return null;

  const enRange = t.match(/from\s+(?:question\s+)?(\d{1,3})\s+to\s+(?:question\s+)?(\d{1,3})/i);
  const viRange = t.match(/từ\s+câu\s+(\d{1,3})\s+đến\s+(?:câu\s+)?(\d{1,3})/i);
  const rm = enRange || viRange;
  return {
    start: rm ? Number(rm[1]) : null,
    end: rm ? Number(rm[2]) : null
  };
}

function isStandaloneInstructionLine(cleanLine) {
  const t = cleanLine.trim();
  return /^Mark\s+the\s+letter\s+A,\s*B,\s*C\s+or\s+D\b/i.test(t);
}

function isExamMetaHeaderLine(cleanLine) {
  const t = cleanLine.trim();
  return /^(?:BỘ\s+GIÁO\s+DỤC|SỞ\s+GIÁO\s+DỤC|KỲ\s+THI|ĐỀ\s+THI|Họ,?\s*tên\s+thí\s+sinh|Số\s+báo\s+danh|Mã\s+đề|Thời\s+gian\s+làm\s+bài|Môn\s+thi)/i.test(
    t
  );
}

// Tách các phương án A. B. C. D. hoặc a) b) c) d) nằm trên cùng 1 dòng mà vẫn giữ nguyên style markers
export function expandInlineOptionLines(rawLines) {
  const out = [];
  const OPEN_TAGS = "(?:⟦(?:HL|UL|CLR|B)⟧\\s*)*";
  const CLOSE_TAGS = "(?:\\s*⟦\\/(?:HL|UL|CLR|B)⟧)*";

  // Nhận diện ranh giới phương án khi đứng sau >=2 khoảng trắng / tab, giữ nguyên cụm marker mở/đóng quanh chữ cái và dấu chấm
  const mcInlineRe = new RegExp(
    `(?:^|\\s{2,}|\\t)(${OPEN_TAGS}[*✓✔]?\\s*${OPEN_TAGS}[A-D]${CLOSE_TAGS}\\s*\\*?${CLOSE_TAGS}[\\.\\)]${CLOSE_TAGS})\\s+`,
    "g"
  );

  const tfInlineRe = new RegExp(
    `(?:^|\\s{2,}|\\t)(${OPEN_TAGS}[*✓✔]?\\s*${OPEN_TAGS}[a-d]${CLOSE_TAGS}\\s*\\*?${CLOSE_TAGS}[\\)]${CLOSE_TAGS})\\s+`,
    "g"
  );

  const singleSpaceMcNormRe = new RegExp(
    `(\\S)\\s+(${OPEN_TAGS}[*✓✔]?\\s*${OPEN_TAGS}[B-D]${CLOSE_TAGS}\\s*\\*?${CLOSE_TAGS}[\\.\\)]${CLOSE_TAGS}\\s+)`,
    "g"
  );

  for (const rawInputLine of rawLines) {
    if (!rawInputLine) continue;
    const rawLine = coalesceAdjacentStyleMarkers(rawInputLine);
    const clean = stripStyleMarkers(rawLine);
    if (!clean) {
      if (/⟦IMG(?:_UNSUPPORTED)?:[^⟧]+⟧|⟦IMG_CHART⟧|⟦MATH_WARN⟧/.test(rawLine)) {
        out.push(rawLine.trim());
      }
      continue;
    }

    // Giữ nguyên dòng bảng số liệu Markdown (| ... |) không tách thành phương án
    if (clean.startsWith("|") && clean.endsWith("|")) {
      out.push(rawLine.trim());
      continue;
    }

    // Nếu 1 dòng chứa cả A. B. C. D. chỉ cách nhau 1 dấu cách (thường gặp trong PDF), chuẩn hóa thành 2 dấu cách trước B/C/D
    // Và nếu "Question 3. A. in   B. on..." dính liền "Question 3." với "A." chỉ bằng 1 dấu cách, tách trước A.
    let working = rawLine;
    if (
      /\bA[\.\)]\s+\S/.test(clean) &&
      /\bB[\.\)]\s+\S/.test(clean) &&
      (/\bC[\.\)]\s+\S/.test(clean) || /\s{2,}/.test(rawLine))
    ) {
      working = working.replace(
        new RegExp(
          `^(${OPEN_TAGS}(?:C(?:â|a)u|Question|B(?:à|a)i)\\s*\\d{1,3}(?:\\s*\\([^)]*\\))?\\s*[:.]${CLOSE_TAGS})\\s+(${OPEN_TAGS}[*✓✔]?\\s*${OPEN_TAGS}A${CLOSE_TAGS}\\s*\\*?${CLOSE_TAGS}[\\.\\)]${CLOSE_TAGS}\\s+)`,
          "i"
        ),
        "$1   $2"
      );
      working = working.replace(singleSpaceMcNormRe, "$1   $2");
    }

    const splitIndices = [];
    for (const rx of [mcInlineRe, tfInlineRe]) {
      rx.lastIndex = 0;
      let m;
      while ((m = rx.exec(working)) !== null) {
        const tokenOffset = m.index + m[0].indexOf(m[1]);
        if (tokenOffset > 0) splitIndices.push(tokenOffset);
      }
    }

    if (splitIndices.length === 0) {
      out.push(working.trim());
      continue;
    }

    const uniq = Array.from(new Set(splitIndices)).sort((a, b) => a - b);
    let prev = 0;
    let openTags = [];

    const updateOpenTags = (chunk) => {
      const tagRe = /⟦(\/?)(HL|UL|CLR|B)⟧/g;
      let tm;
      while ((tm = tagRe.exec(chunk)) !== null) {
        const isClose = tm[1] === "/";
        const name = tm[2];
        if (!isClose) {
          openTags.push(name);
        } else {
          const lastIdx = openTags.lastIndexOf(name);
          if (lastIdx !== -1) openTags.splice(lastIdx, 1);
        }
      }
    };

    for (const idx of uniq) {
      const piece = working.slice(prev, idx).trim();
      if (piece) {
        const prefix = openTags.map((t) => `⟦${t}⟧`).join("");
        updateOpenTags(piece);
        const suffix = [...openTags].reverse().map((t) => `⟦/${t}⟧`).join("");
        out.push(`${prefix}${piece}${suffix}`);
      }
      prev = idx;
    }
    const tail = working.slice(prev).trim();
    if (tail) {
      const prefix = openTags.map((t) => `⟦${t}⟧`).join("");
      updateOpenTags(tail);
      const suffix = [...openTags].reverse().map((t) => `⟦/${t}⟧`).join("");
      out.push(`${prefix}${tail}${suffix}`);
    }
  }

  return out;
}

function hasNonEmptyTag(raw, tagName) {
  const re = new RegExp(`⟦${tagName}⟧([\\s\\S]*?)⟦\\/${tagName}⟧`, "g");
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (stripStyleMarkers(m[1]).length > 0) return true;
  }
  return false;
}

function parseOptionLine(rawLine, activePart) {
  // Kiểm tra phương án A, B, C, D hoặc mệnh đề a, b, c, d
  // Loại bỏ tạm thời style markers để nhận diện prefix, nhưng phân tích tín hiệu style trên chuỗi gốc
  const clean = stripStyleMarkers(rawLine);

  // Dạng [x] A. ... hoặc (x) A. ... hoặc *A. ... hoặc A*. ... hoặc ✓ A. ...
  const mcMatch = clean.match(
    /^(?:\[\s*(x|X|✓|✔|\*)\s*\]|\(\s*(x|X|✓|✔|\*)\s*\)|([*✓✔]))?\s*([A-D])\s*(\*)?[\.\)]\s*(.*)$/
  );
  const tfMatch = clean.match(
    /^(?:\[\s*(x|X|✓|✔|\*)\s*\]|\(\s*(x|X|✓|✔|\*)\s*\)|([*✓✔]))?\s*([a-d])\s*(\*)?[\.\)]\s+(.*)$/
  );

  // Phân biệt chữ hoa A-D và chữ thường a-d (trong Phần III Trả lời ngắn, các ý a) b) c) d) là mệnh đề nằm trong đề bài, không phải câu Đúng/Sai)
  if (
    tfMatch &&
    activePart !== "short_answer" &&
    tfMatch[4] === tfMatch[4].toLowerCase() &&
    (activePart === "true_false" || /^[a-d]\)/.test(clean.replace(/^[*✓✔\[\]xX()\s]+/, "")))
  ) {
    const code = tfMatch[4].toLowerCase();
    let body = tfMatch[6].trim();
    let hasStar = Boolean(tfMatch[1] || tfMatch[2] || tfMatch[3] || tfMatch[5]);

    if (/(\(\*\)|\[\*\]|\*)$/.test(body)) {
      hasStar = true;
      body = body.replace(/\s*(\(\*\)|\[\*\]|\*)$/, "").trim();
    }

    // Kiểm tra nhãn [Đúng]/[Sai] hoặc (Đúng)/(Sai) hoặc -> Đúng/Sai ở cuối mệnh đề
    let explicitTF = null;
    // Trường hợp có cả 2 chữ "Đúng / Sai" nhưng 1 chữ được highlight/gạch chân/in đậm: VD "[⟦HL⟧Đúng⟦/HL⟧ / Sai]"
    const hlMatches = Array.from(rawLine.matchAll(/⟦(?:HL|UL|CLR)⟧([\s\S]*?)⟦\/(?:HL|UL|CLR)⟧/g)).map(
      (m) => stripStyleMarkers(m[1]).trim()
    );
    const hlTrue = hlMatches.some((t) => /^(?:Đúng|Đ|True)$/i.test(t));
    const hlFalse = hlMatches.some((t) => /^(?:Sai|S|False)$/i.test(t));
    if (hlTrue && !hlFalse && /(?:Đúng|Đ)\s*[\/|,-]\s*(?:Sai|S)/i.test(clean)) {
      explicitTF = true;
      body = body.replace(/\s*[\[\(]?\s*(?:Đúng|Đ)\s*[\/|,-]\s*(?:Sai|S)\s*[\]\)]?\s*$/i, "").trim();
    } else if (hlFalse && !hlTrue && /(?:Đúng|Đ)\s*[\/|,-]\s*(?:Sai|S)/i.test(clean)) {
      explicitTF = false;
      body = body.replace(/\s*[\[\(]?\s*(?:Đúng|Đ)\s*[\/|,-]\s*(?:Sai|S)\s*[\]\)]?\s*$/i, "").trim();
    } else if (/(?:\[\s*(?:Đúng|Đ|True)\s*\]|\(\s*(?:Đúng|Đ|True)\s*\)|(?:[-–—>:]\s*(?:Đúng|True)))$/i.test(body)) {
      explicitTF = true;
      body = body
        .replace(/\s*(?:\[\s*(?:Đúng|Đ|True)\s*\]|\(\s*(?:Đúng|Đ|True)\s*\)|(?:[-–—>:]\s*(?:Đúng|True)))$/i, "")
        .trim();
    } else if (/(?:\[\s*(?:Sai|S|False)\s*\]|\(\s*(?:Sai|S|False)\s*\)|(?:[-–—>:]\s*(?:Sai|False)))$/i.test(body)) {
      explicitTF = false;
      body = body
        .replace(/\s*(?:\[\s*(?:Sai|S|False)\s*\]|\(\s*(?:Sai|S|False)\s*\)|(?:[-–—>:]\s*(?:Sai|False)))$/i, "")
        .trim();
    }

    return {
      kind: "true_false",
      code,
      text: body,
      explicitTF,
      signals: {
        asterisk: hasStar,
        highlight: hasNonEmptyTag(rawLine, "HL"),
        underline: hasNonEmptyTag(rawLine, "UL"),
        color: hasNonEmptyTag(rawLine, "CLR"),
        bold: hasNonEmptyTag(rawLine, "B")
      }
    };
  }

  if (mcMatch && mcMatch[4] === mcMatch[4].toUpperCase()) {
    const code = mcMatch[4].toUpperCase();
    let body = mcMatch[6].trim();
    let hasStar = Boolean(mcMatch[1] || mcMatch[2] || mcMatch[3] || mcMatch[5]);

    if (/(\(\*\)|\[\*\])$/.test(body)) {
      hasStar = true;
      body = body.replace(/\s*(\(\*\)|\[\*\])$/, "").trim();
    } else if (/^\*\s+/.test(body)) {
      hasStar = true;
      body = body.replace(/^\*\s+/, "").trim();
    }

    // Kiểm tra xem chữ cái A/B/C/D ở đầu có được in đậm / gạch chân / highlight / tô màu riêng không
    const prefixSlice = rawLine.slice(0, Math.min(rawLine.length, 48));
    const boldPrefixRe = new RegExp(`⟦B⟧[^⟦]*\\b${code}(?:[\\.\\)]|\\b)[^⟦]*⟦\\/B⟧`);
    const ulPrefixRe = new RegExp(`⟦UL⟧[^⟦]*\\b${code}(?:[\\.\\)]|\\b)[^⟦]*⟦\\/UL⟧`);
    const hlPrefixRe = new RegExp(`⟦HL⟧[^⟦]*\\b${code}(?:[\\.\\)]|\\b)[^⟦]*⟦\\/HL⟧`);
    const clrPrefixRe = new RegExp(`⟦CLR⟧[^⟦]*\\b${code}(?:[\\.\\)]|\\b)[^⟦]*⟦\\/CLR⟧`);

    // Kiểm tra phần thân sau "A." có in đậm không
    const afterPrefixRaw = rawLine.replace(
      /^[\s\S]*?[A-D](?:⟦\/(?:HL|UL|CLR|B)⟧)*\s*\*?[\.\)](?:⟦\/(?:HL|UL|CLR|B)⟧)*\s*/,
      ""
    );

    return {
      kind: "multiple_choice",
      code,
      text: body || code,
      signals: {
        asterisk: hasStar,
        highlight: hasNonEmptyTag(rawLine, "HL") || hlPrefixRe.test(prefixSlice),
        underline: hasNonEmptyTag(rawLine, "UL") || ulPrefixRe.test(prefixSlice),
        color: hasNonEmptyTag(rawLine, "CLR") || clrPrefixRe.test(prefixSlice),
        boldPrefix: boldPrefixRe.test(prefixSlice),
        boldBody: hasNonEmptyTag(afterPrefixRaw, "B")
      }
    };
  }

  return null;
}

function parseTrueFalseAnswerString(rawAns) {
  const s = stripStyleMarkers(rawAns).trim();
  if (!s) return null;

  // Dạng có gắn nhãn a, b, c, d: "a) Đ, b) S, c) Đ, d) Đ" hoặc "a-Đúng; b-Sai..."
  const labeled = {};
  const labeledRe = /\b([a-d])\s*[\.\):\-=]?\s*(Đúng|Sai|Đ|S|True|False|T|F)(?=$|[\s,;|.\)\]])/gi;
  let lm;
  let foundLabeled = 0;
  while ((lm = labeledRe.exec(s)) !== null) {
    const key = lm[1].toLowerCase();
    const val = /^(?:Đúng|Đ|True|T)$/i.test(lm[2]);
    labeled[key] = val;
    foundLabeled++;
  }
  if (foundLabeled >= 2) {
    return ["a", "b", "c", "d"].map((k) => (k in labeled ? labeled[k] : false));
  }

  // Dạng viết liền "ĐĐSS" hoặc "Đ-Đ-S-S" hoặc "Đúng, Đúng, Sai, Sai"
  const compactMatch = s.match(/^([ĐDSFT])\s*[-,;/|\s]?\s*([ĐDSFT])\s*[-,;/|\s]?\s*([ĐDSFT])\s*[-,;/|\s]?\s*([ĐDSFT])$/i);
  if (compactMatch) {
    return [1, 2, 3, 4].map((i) => /^(?:Đ|D|T)$/i.test(compactMatch[i]));
  }

  const wordTokens = Array.from(
    s.matchAll(/(?:^|[\s,;|(\[-])(Đúng|Sai|True|False|Đ|S)(?=$|[\s,;|)\].-])/gi)
  ).map((m) => m[1]);
  if (wordTokens.length === 4) {
    return wordTokens.map((w) => /^(?:Đúng|True|Đ)$/i.test(w));
  }

  return null;
}

// Phân tích khu vực Bảng đáp án riêng + Lời giải chi tiết cuối tài liệu
function parseAnswerKeyAndSolutions(answerLines, tables) {
  // Lưu theo key `${part}:${num}` VÀ `any:${num}`
  const mcAnswers = new Map();
  const tfAnswers = new Map();
  const saAnswers = new Map();
  const explanations = new Map();

  const setMap = (map, part, num, val) => {
    if (!num || num < 1) return;
    if (part) map.set(`${part}:${num}`, val);
    if (!map.has(`any:${num}`)) map.set(`any:${num}`, val);
  };

  // 1. Quét các bảng cấu trúc (<w:tbl> từ Word hoặc grid từ PDF)
  for (const tbl of tables || []) {
    let tablePart = null;
    let currentHeaderNums = null;

    for (let r = 0; r < tbl.length; r++) {
      const cells = tbl[r].map((c) => stripStyleMarkers(c)).filter((c) => c.length > 0);
      if (cells.length === 0) continue;

      const joinedRow = cells.join(" ");
      const sec = detectSectionHeader(joinedRow);
      if (sec) {
        tablePart = sec;
        currentHeaderNums = null;
        continue;
      }

      // Bỏ qua hàng tiêu đề lặp nhiều cột kiểu ["Câu", "Đáp án", "Câu", "Đáp án", ...]
      if (
        cells.length >= 2 &&
        cells.length % 2 === 0 &&
        cells.every((c, idx) =>
          idx % 2 === 0 ? /^C(?:â|a)u$/i.test(c) : /^(?:Đáp\s*án|ĐA)$/i.test(c)
        )
      ) {
        continue;
      }

      // Kiểm tra hàng cặp dọc nhiều cột: ["1", "A", "11", "A", "21", "A", "31", "D"]
      if (
        cells.length >= 2 &&
        cells.length % 2 === 0 &&
        cells.every((c, idx) =>
          idx % 2 === 0
            ? /^(?:C(?:â|a)u\s*)?\d{1,3}$/i.test(c.replace(/\s+/g, ""))
            : /^[A-D]$/i.test(c.trim())
        )
      ) {
        for (let c = 0; c < cells.length; c += 2) {
          const qNum = Number(cells[c].replace(/\D+/g, ""));
          const ansLetter = cells[c + 1].trim().toUpperCase();
          if (qNum >= 1) {
            setMap(mcAnswers, tablePart || "multiple_choice", qNum, ansLetter);
          }
        }
        continue;
      }

      // Kiểm tra hàng Đúng/Sai theo từng câu: ["Câu 1", "Đ", "S", "Đ", "Đ"] hoặc ["1", "Đúng", "Sai", "Đúng", "Sai"]
      if (cells.length === 5) {
        const rowQMatch = cells[0].match(/^(?:C(?:â|a)u\s*)?(\d{1,3})$/i);
        const tfCols = cells.slice(1);
        if (rowQMatch && tfCols.every((c) => /^(?:Đúng|Sai|Đ|S|True|False|T|F)$/i.test(c))) {
          const obj = {
            a: /^(?:Đúng|Đ|True|T)$/i.test(tfCols[0]),
            b: /^(?:Đúng|Đ|True|T)$/i.test(tfCols[1]),
            c: /^(?:Đúng|Đ|True|T)$/i.test(tfCols[2]),
            d: /^(?:Đúng|Đ|True|T)$/i.test(tfCols[3])
          };
          setMap(tfAnswers, tablePart || "true_false", Number(rowQMatch[1]), obj);
          continue;
        }
      }

      // Kiểm tra hàng tiêu đề số câu: ["Câu", "1", "2", "3", "4"] hoặc ["1", "2", "3", "4"]
      // Ghép các chữ số bị xuống dòng trong ô bảng Word (VD: "1 1" -> "11")
      const hasCauLabel = Boolean(cells[0] && /^C(?:â|a)u$/i.test(cells[0]));
      const maybeNums = (hasCauLabel ? cells.slice(1) : cells).map((c) => c.replace(/\s+/g, ""));
      if (
        maybeNums.length >= (hasCauLabel ? 1 : 2) &&
        maybeNums.every((c) => /^\d{1,3}$/.test(c))
      ) {
        currentHeaderNums = maybeNums.map((c) => Number(c));
        continue;
      }

      // Nếu hàng trước là dãy số câu (1, 2, 3...) thì đối chiếu từng cột
      if (currentHeaderNums && currentHeaderNums.length >= 1) {
        const valueCells =
          cells.length === currentHeaderNums.length + 1 &&
          /^(?:Đáp\s*(?:án|số)|ĐA|ĐS|Kết\s*quả|KQ|Mã\s*đề|\d{3,4})/i.test(cells[0])
            ? cells.slice(1)
            : cells;

        if (valueCells.length === currentHeaderNums.length) {
          let matchedRow = false;
          for (let c = 0; c < currentHeaderNums.length; c++) {
            const qNum = currentHeaderNums[c];
            const cell = valueCells[c].trim();

            if (/^[A-D]$/i.test(cell)) {
              setMap(mcAnswers, tablePart || "multiple_choice", qNum, cell.toUpperCase());
              matchedRow = true;
            } else if (/^([a-d])[\.\)]\s*(Đúng|Sai|Đ|S)$/i.test(cell)) {
              const m = cell.match(/^([a-d])[\.\)]\s*(Đúng|Sai|Đ|S)$/i);
              const key = `${tablePart || "true_false"}:${qNum}`;
              const cur = tfAnswers.get(key) || { a: false, b: false, c: false, d: false };
              cur[m[1].toLowerCase()] = /^(?:Đúng|Đ)$/i.test(m[2]);
              tfAnswers.set(key, cur);
              tfAnswers.set(`any:${qNum}`, cur);
              matchedRow = true;
            } else {
              const tfArr = parseTrueFalseAnswerString(cell);
              if (tfArr) {
                const obj = { a: tfArr[0], b: tfArr[1], c: tfArr[2], d: tfArr[3] };
                setMap(tfAnswers, tablePart || "true_false", qNum, obj);
                matchedRow = true;
              } else {
                const numAns = normalizeShortNumeric(cell);
                if (numAns) {
                  setMap(saAnswers, tablePart || "short_answer", qNum, numAns);
                  matchedRow = true;
                }
              }
            }
          }
          // Giữ currentHeaderNums cho các hàng tiếp theo nếu là bảng Đúng/Sai nhiều dòng (a, b, c, d)
          const isMultiRowTf = valueCells.some((v) => /^[a-c][\.\)]\s*(?:Đúng|Sai|Đ|S)$/i.test(v.trim()));
          if (matchedRow && !isMultiRowTf) {
            currentHeaderNums = null;
          }
          if (matchedRow) continue;
        }
      }

      // Cặp trong từng ô: "1.A", "2-C", "Câu 3: B", "1: 7,35"
      for (const cell of cells) {
        const pairMc = cell.match(/^(?:Câu\s*)?(\d{1,3})\s*[\.\):\-–—\s]\s*([A-D])$/i);
        if (pairMc) {
          setMap(mcAnswers, tablePart || "multiple_choice", Number(pairMc[1]), pairMc[2].toUpperCase());
          continue;
        }
        const pairSa = cell.match(/^(?:Câu\s*)?(\d{1,3})\s*[:\-–—]\s*(-?[0-9]+(?:[.,][0-9]+)?)$/);
        if (pairSa && normalizeShortNumeric(pairSa[2])) {
          setMap(saAnswers, tablePart || "short_answer", Number(pairSa[1]), normalizeShortNumeric(pairSa[2]));
        }
      }
    }
  }

  // 2. Quét các dòng văn bản ở phần Đáp án & Lời giải chi tiết
  let activePart = null;
  let inDetailedSolutions = false;
  let headerCols = null;
  let currentSolKey = null;
  let currentSolLines = [];

  const flushSolution = () => {
    if (!currentSolKey || currentSolLines.length === 0) return;
    const text = currentSolLines.join("\n").trim();
    if (text) {
      explanations.set(currentSolKey, text);
      const numOnly = currentSolKey.split(":")[1];
      if (!explanations.has(`any:${numOnly}`)) {
        explanations.set(`any:${numOnly}`, text);
      }

      // Trích xuất đáp án dự phòng từ lời giải nếu bảng đáp án chưa có
      const chooseMc = text.match(/(?:Chọn|Đáp\s*án(?:\s*đúng)?(?:\s*là)?)\s*[:.]?\s*([A-D])\b/);
      if (chooseMc && !mcAnswers.has(currentSolKey)) {
        mcAnswers.set(currentSolKey, chooseMc[1].toUpperCase());
      }

      const tfMatches = Array.from(
        text.matchAll(/(?:^|\n)\s*([a-d])[\.\)]\s*(ĐÚNG|SAI|Đúng|Sai)\b/g)
      );
      if (tfMatches.length === 4 && !tfAnswers.has(currentSolKey)) {
        const obj = { a: false, b: false, c: false, d: false };
        for (const m of tfMatches) {
          obj[m[1].toLowerCase()] = /^Đ/i.test(m[2]);
        }
        tfAnswers.set(currentSolKey, obj);
      }

      const saRes = text.match(
        /(?:Kết\s*quả|Đáp\s*số|Đáp\s*án|Làm\s*tròn[^:]{0,40})\s*[:=]\s*\$?(-?[0-9]+(?:[.,][0-9]+)?)\$?/i
      );
      if (saRes && normalizeShortNumeric(saRes[1]) && !saAnswers.has(currentSolKey)) {
        saAnswers.set(currentSolKey, normalizeShortNumeric(saRes[1]));
      } else if (!saAnswers.has(currentSolKey)) {
        const countRes = text.match(/Có\s+(\d{1,2})\s+(?:phát\s*biểu|mệnh\s*đề|ý|nhận\s*định)\s+đúng/i);
        if (countRes && normalizeShortNumeric(countRes[1])) {
          saAnswers.set(currentSolKey, normalizeShortNumeric(countRes[1]));
        }
      }
    }
    currentSolKey = null;
    currentSolLines = [];
  };

  for (const rawLine of answerLines) {
    const line = stripStyleMarkers(rawLine);
    if (!line || isNoiseFooterLine(line)) continue;

    const solSec = detectDetailedSolutionSection(line);
    if (solSec) {
      flushSolution();
      inDetailedSolutions = true;
      if (solSec.part) activePart = solSec.part;
      headerCols = null;
      continue;
    }

    const sec = detectSectionHeader(line);
    if (sec) {
      flushSolution();
      activePart = sec;
      headerCols = null;
      continue;
    }

    // Tự động nhận diện bắt đầu phần Lời giải chi tiết khi gặp "Câu 1" / "Câu 1. Chọn A" / "Câu 1 – Đáp án C"
    if (!inDetailedSolutions && !headerCols) {
      const autoSolStart = line.match(/^C(?:â|a)u\s+(\d{1,3})(?:\s*[:.\-–—]\s*(.*))?$/i);
      if (autoSolStart) {
        const rem = (autoSolStart[2] || "").trim();
        const isCompactAnswerKey =
          Boolean(rem) &&
          (Boolean(parseTrueFalseAnswerString(rem)) ||
            /^[A-D]$/i.test(rem) ||
            Boolean(normalizeShortNumeric(rem)));
        if (
          !isCompactAnswerKey &&
          (rem === "" || /^(?:Chọn|Đáp\s*án)\s+[A-D]\b/i.test(rem))
        ) {
          inDetailedSolutions = true;
        }
      }
    }

    // Nếu đang ở phần Lời giải chi tiết
    if (inDetailedSolutions) {
      const qStart = line.match(/^C(?:â|a)u\s+(\d{1,3})\s*[:.\-–—]?\s*(.*)$/i);
      if (qStart) {
        flushSolution();
        const qNum = Number(qStart[1]);
        currentSolKey = `${activePart || "multiple_choice"}:${qNum}`;
        if (qStart[2]) currentSolLines.push(qStart[2]);
        continue;
      }
      if (currentSolKey) {
        currentSolLines.push(line);
        continue;
      }
    }

    // Nhận diện hàng tiêu đề cột số câu trong PDF: "Câu   1   2   3   4 ..."
    const colHeaderMatch = line.match(/^Câu(?:\s+(\d{1,3})){2,}\s*$/i);
    if (colHeaderMatch || (/^(?:\d{1,3}\s+){2,}\d{1,3}$/.test(line) && !activePart?.includes("short"))) {
      const nums = (line.match(/\d{1,3}/g) || []).map(Number);
      if (nums.length >= 2) {
        headerCols = nums;
        continue;
      }
    }

    // Đối chiếu hàng giá trị dưới headerCols trong PDF (Phần I, Phần II 4 dòng a/b/c/d, Phần III đáp số có hoặc không có đơn vị)
    if (headerCols && headerCols.length >= 2) {
      const strippedLabel = line.replace(/^(?:Đáp\s*(?:án|số)|ĐA|ĐS|Kết\s*quả|KQ)\s+/i, "").trim();

      // Phần II dạng cột: "a) Đ   a) Đ   a) Đ   a) Đ"
      const tfColItems = Array.from(
        strippedLabel.matchAll(/([a-d])[\.\)]\s*(Đúng|Sai|Đ|S)(?=$|[\s,;|])/gi)
      );
      if (tfColItems.length === headerCols.length) {
        tfColItems.forEach((m, idx) => {
          const qNum = headerCols[idx];
          const key = `${activePart || "true_false"}:${qNum}`;
          const cur = tfAnswers.get(key) || { a: false, b: false, c: false, d: false };
          cur[m[1].toLowerCase()] = /^(?:Đúng|Đ)$/i.test(m[2]);
          tfAnswers.set(key, cur);
          tfAnswers.set(`any:${qNum}`, cur);
        });
        if (tfColItems[0][1].toLowerCase() === "d") {
          headerCols = null;
        }
        continue;
      }

      // Phần I dạng cột: "A   C   B   D   A ..."
      const mcColTokens = strippedLabel.split(/\s+/);
      if (
        mcColTokens.length === headerCols.length &&
        mcColTokens.every((tok) => /^[A-D]$/i.test(tok))
      ) {
        mcColTokens.forEach((tok, idx) => {
          setMap(mcAnswers, activePart || "multiple_choice", headerCols[idx], tok.toUpperCase());
        });
        headerCols = null;
        continue;
      }

      // Phần III dạng cột (hỗ trợ cả đáp số kèm đơn vị: "1   0,04 s   0,8 m   3   144 cm/s   0,48 μm")
      const saColTokens = Array.from(
        strippedLabel.matchAll(
          /(-?[0-9]+(?:[.,][0-9]+)?)(?:\s+(?:[a-zA-ZµμΩ°%À-ỹ]+(?:\/[a-zA-ZµμΩ°%À-ỹ0-9^]+)*))?(?=$|\s)/g
        )
      ).map((m) => normalizeShortNumeric(m[1]));
      if (
        saColTokens.length === headerCols.length &&
        saColTokens.every(Boolean)
      ) {
        saColTokens.forEach((val, idx) => {
          setMap(saAnswers, activePart || "short_answer", headerCols[idx], val);
        });
        headerCols = null;
        continue;
      }
    }

    // Dạng hàng bảng Đúng/Sai trích xuất từ PDF: "1   Đúng   Đúng   Sai   Đúng" (không có dấu chấm/hai chấm sau số câu)
    if (!activePart || activePart === "true_false") {
      const tfTableLine = line.match(
        /^(?:C(?:â|a)u\s*)?(\d{1,3})\s+(Đúng|Sai|Đ|S|True|False)\s+(Đúng|Sai|Đ|S|True|False)\s+(Đúng|Sai|Đ|S|True|False)\s+(Đúng|Sai|Đ|S|True|False)$/i
      );
      if (tfTableLine) {
        setMap(tfAnswers, activePart || "true_false", Number(tfTableLine[1]), {
          a: /^(?:Đúng|Đ|True)$/i.test(tfTableLine[2]),
          b: /^(?:Đúng|Đ|True)$/i.test(tfTableLine[3]),
          c: /^(?:Đúng|Đ|True)$/i.test(tfTableLine[4]),
          d: /^(?:Đúng|Đ|True)$/i.test(tfTableLine[5])
        });
        continue;
      }
    }

    // Dạng dòng Đúng/Sai cho từng câu: "Câu 1: a) Đ, b) Đ, c) S, d) S" hoặc "1. Đ-Đ-S-S"
    const tfLineMatch = line.match(/^(?:C(?:â|a)u\s*)?(\d{1,3})\s*[\.\):\-–—]\s*(.+)$/i);
    if (tfLineMatch && (!activePart || activePart === "true_false")) {
      const tfArr = parseTrueFalseAnswerString(tfLineMatch[2]);
      if (tfArr) {
        setMap(tfAnswers, activePart || "true_false", Number(tfLineMatch[1]), {
          a: tfArr[0],
          b: tfArr[1],
          c: tfArr[2],
          d: tfArr[3]
        });
        continue;
      }
    }

    // Dạng danh sách cặp Phần I trên cùng 1 dòng: "1.A  2.C  3.B  4.D" hoặc "1-A; 2-C; 3-B" hoặc "1A 2C 3B"
    if (!activePart || activePart === "multiple_choice") {
      const pairMatches = Array.from(
        line.matchAll(/(?:^|[\s,;|]+)(?:C(?:â|a)u\s*)?(\d{1,3})\s*(?:[\.\):\-–—=]\s*|\s+)([A-D])(?=$|[\s,;|.])/gi)
      );
      if (pairMatches.length >= 1 && !/^C(?:â|a)u\s+\d+\s*[:.].{8,}/i.test(line)) {
        for (const pm of pairMatches) {
          setMap(mcAnswers, activePart || "multiple_choice", Number(pm[1]), pm[2].toUpperCase());
        }
        continue;
      }
      const compactPairs = Array.from(line.matchAll(/\b(\d{1,2})([A-D])\b/g));
      if (compactPairs.length >= 2) {
        for (const cp of compactPairs) {
          setMap(mcAnswers, activePart || "multiple_choice", Number(cp[1]), cp[2].toUpperCase());
        }
        continue;
      }
    }

    // Dạng cặp Phần III: "Câu 1: 7,35" hoặc "1) 1152   2) 5,91"
    if (!activePart || activePart === "short_answer") {
      const saPairs = Array.from(
        line.matchAll(/(?:^|[\s;|]+)(?:C(?:â|a)u\s*)?(\d{1,3})\s*[\.\):\-–—=]\s*(-?[0-9]+(?:[.,][0-9]+)?)(?=$|[\s;|])/gi)
      );
      if (saPairs.length >= 1) {
        for (const sp of saPairs) {
          const cleanNum = normalizeShortNumeric(sp[2]);
          if (cleanNum) {
            setMap(saAnswers, activePart || "short_answer", Number(sp[1]), cleanNum);
          }
        }
      }
    }
  }

  flushSolution();

  return { mcAnswers, tfAnswers, saAnswers, explanations };
}

export function parseExamDocument({ lines = [], tables = [], mediaMap = {} }) {
  // Tách phần thân câu hỏi và phần Bảng đáp án / Lời giải ở cuối file TRƯỚC KHI tách dòng phương án inline
  // để không làm vỡ cấu trúc hàng nhiều cột của Bảng đáp án riêng (VD: "a) Đ   a) S   a) Đ   a) S")
  let splitIdx = -1;
  let seenAnyQuestion = false;
  for (let i = 0; i < lines.length; i++) {
    const clean = stripStyleMarkers(lines[i]);
    if (/^(?:C(?:â|a)u\s*\d+|Question\s*\d+|\d{1,3}[\.\)]\s+\S)/i.test(clean)) {
      seenAnyQuestion = true;
    }
    if (
      seenAnyQuestion &&
      (isAnswerKeySectionHeading(clean) || /^[-–—_=\s]*(?:H(?:Ế|E)T|THE\s+END)[-–—_=\s]*$/i.test(clean))
    ) {
      splitIdx = i;
      break;
    }
  }

  const rawQuestionLines = splitIdx >= 0 ? lines.slice(0, splitIdx) : lines;
  const answerLines = splitIdx >= 0 ? lines.slice(splitIdx + 1) : [];
  const questionLines = expandInlineOptionLines(rawQuestionLines);

  const externalKeys = parseAnswerKeyAndSolutions(answerLines, tables);

  const rawQuestions = [];
  let current = null;
  let activePart = "multiple_choice";
  let inInlineSolution = false;
  let collectingPassage = false;
  let passageLines = [];
  let pendingPassageRange = null;
  let activePassage = null; // { text, start, end }

  const flushCurrent = () => {
    if (!current) return;
    rawQuestions.push(current);
    current = null;
    inInlineSolution = false;
  };

  const finalizeCollectedPassage = () => {
    if (!collectingPassage) return;
    const text = passageLines.join("\n").trim();
    if (text) {
      activePassage = {
        text,
        start: pendingPassageRange?.start ?? null,
        end: pendingPassageRange?.end ?? null
      };
    }
    collectingPassage = false;
    passageLines = [];
    pendingPassageRange = null;
  };

  for (const rawLine of questionLines) {
    // Tách marker hình minh họa và cảnh báo công thức trước khi xóa style marker
    const lineImgIds = Array.from(String(rawLine || "").matchAll(IMG_TOKEN_RE)).map((m) => m[1]);
    const lineUnsupportedImgs = Array.from(
      String(rawLine || "").matchAll(IMG_UNSUPPORTED_TOKEN_RE)
    ).map((m) => m[1]);
    const hasChartMarker = String(rawLine || "").includes(IMG_CHART_MARKER);
    const hasMathWarn = String(rawLine || "").includes(MATH_WARN_MARKER);

    const attachLineMedia = (targetQ) => {
      if (!targetQ) return;
      if (hasMathWarn) {
        targetQ.needsMathCheck = true;
      }
      for (const imgId of lineImgIds) {
        const entry = mediaMap?.[imgId];
        if (entry?.blob && !targetQ.localImageBlob) {
          targetQ.localImageBlob = entry.blob;
          targetQ.localPreviewUrl = entry.previewUrl || null;
          if (entry.targetPath) {
            targetQ.sourceMediaPath = entry.targetPath;
          }
        }
      }
      if (hasChartMarker && !targetQ.localImageBlob && !targetQ.imageNote) {
        targetQ.imageNote =
          "Câu hỏi có biểu đồ hoặc hình vẽ gốc trong Word. Chọn ảnh chụp biểu đồ hoặc lưu tệp sang PDF để tự cắt hình.";
      }
      if (lineUnsupportedImgs.length > 0 && !targetQ.localImageBlob && !targetQ.imageNote) {
        targetQ.imageNote =
          "Tệp Word chứa hình định dạng cũ (WMF/EMF) không hiển thị trực tiếp trên web. Chọn ảnh thay thế hoặc lưu sang PDF để cắt hình.";
      }
    };

    const clean = stripStyleMarkers(rawLine);
    if (!clean) {
      if (current && (lineImgIds.length > 0 || lineUnsupportedImgs.length > 0 || hasChartMarker || hasMathWarn)) {
        attachLineMedia(current);
      }
      continue;
    }
    if (isNoiseFooterLine(clean)) continue;

    const sec = detectSectionHeader(clean);
    if (sec) {
      flushCurrent();
      finalizeCollectedPassage();
      activePassage = null;
      activePart = sec;
      continue;
    }

    // Nhận diện bắt đầu một đoạn văn đọc hiểu / ngữ liệu chung (Read the passage... / Read the following flyer... / Đọc đoạn văn sau...)
    const pIntro = parsePassageIntro(clean);
    if (pIntro) {
      flushCurrent();
      collectingPassage = true;
      passageLines = [clean];
      pendingPassageRange = pIntro;
      activePassage = null;
      continue;
    }

    // Dòng chỉ dẫn độc lập cho nhóm câu hỏi không có đoạn văn chung (VD: "Mark the letter A, B, C or D... from 25 to 29.")
    if (isStandaloneInstructionLine(clean)) {
      flushCurrent();
      finalizeCollectedPassage();
      activePassage = null;
      continue;
    }

    // Bỏ qua dòng mô tả hướng dẫn chung dưới tiêu đề PHẦN I / II / III (khi không đang gom đoạn văn)
    if (
      !current &&
      !collectingPassage &&
      /^(?:Thí\s+sinh\s+trả\s+lời\s+từ\s+câu|Mỗi\s+câu\s+hỏi\s+thí\s+sinh|Trong\s+mỗi\s+ý\s+a\),\s*b\))/i.test(
        clean
      )
    ) {
      continue;
    }

    // Nhận diện bắt đầu câu hỏi mới: "Câu 1.", "Câu 1:", "Câu 1 (0,25đ):", "Question 1:", hoặc "1. ..."
    const qHeader = clean.match(
      /^(?:(?:C(?:â|a)u|Question|B(?:à|a)i)\s*(\d{1,3})(?:\s*\([^)]*\))?\s*[:.]?\s*|(\d{1,3})[\.\)]\s+)(.*)$/i
    );
    if (qHeader) {
      // Tránh nhầm dòng số thập phân hoặc danh sách con trong đoạn văn khi chưa phải câu mới
      const qNum = Number(qHeader[1] || qHeader[2]);
      const remainder = (qHeader[3] || "").trim();
      const isBareNumber = Boolean(qHeader[2]);
      const matchesPendingPassageStart =
        !collectingPassage ||
        !pendingPassageRange?.start ||
        qNum === pendingPassageRange.start ||
        !isBareNumber;
      const allowBareNewQuestion =
        !isBareNumber ||
        (!collectingPassage && (!current || current.options.length >= 2 || Boolean(current.inlineAnswer))) ||
        (collectingPassage && Boolean(pendingPassageRange?.start) && qNum === pendingPassageRange.start);

      if (allowBareNewQuestion && matchesPendingPassageStart && qNum >= 1) {
        finalizeCollectedPassage();
        flushCurrent();

        // Kiểm tra xem activePassage còn áp dụng cho câu qNum này không
        let attachedPassage = null;
        if (activePassage) {
          if (activePassage.end && qNum > activePassage.end) {
            activePassage = null;
          } else if (!activePassage.start || qNum >= activePassage.start) {
            attachedPassage = activePassage.text;
          }
        }

        const formattedRemainder = extractQuestionRemainderKeepingStyles(rawLine, remainder);

        current = {
          localNum: qNum,
          globalNum: rawQuestions.length + 1,
          part: activePart,
          question_type: activePart,
          passage: attachedPassage,
          textLines: formattedRemainder ? [formattedRemainder] : [],
          options: [],
          inlineAnswer: null,
          explanationLines: [],
          localImageBlob: null,
          localPreviewUrl: null,
          sourceMediaPath: null,
          imageNote: null,
          needsMathCheck: false
        };
        attachLineMedia(current);
        continue;
      }
    }

    // Nếu đang gom nội dung đoạn văn đọc hiểu thì giữ nguyên từng đoạn kèm định dạng in đậm/gạch chân (kể cả khi chưa gặp Question 1)
    if (collectingPassage) {
      if (!isExamMetaHeaderLine(clean)) {
        passageLines.push(preserveInlineStyleMarkers(rawLine));
      }
      continue;
    }

    if (!current) continue;
    attachLineMedia(current);

    // Nhận diện dòng "Đáp án:", "ĐA:", "Đáp số:", "Kết quả:" ngay dưới câu hỏi
    const ansLine = clean.match(/^(?:Đáp\s*án(?:\s*đúng)?|ĐA|Đáp\s*số|Kết\s*quả|Trả\s*lời)\s*[:=]\s*(.+)$/i);
    if (ansLine) {
      current.inlineAnswer = ansLine[1].trim();
      continue;
    }

    // Nhận diện dòng "Lời giải:" / "Hướng dẫn giải:" ngay dưới câu hỏi
    const solLine = clean.match(/^(?:Lời\s*giải|Hướng\s*dẫn(?:\s*giải)?|Giải)\s*[:.]\s*(.*)$/i);
    if (solLine) {
      inInlineSolution = true;
      if (solLine[1]) current.explanationLines.push(solLine[1].trim());
      continue;
    }

    if (inInlineSolution) {
      current.explanationLines.push(clean);
      continue;
    }

    // Nhận diện phương án A/B/C/D hoặc mệnh đề Đúng/Sai a/b/c/d
    const opt = parseOptionLine(rawLine, current.question_type);
    if (opt) {
      if (opt.kind === "true_false" && current.options.length === 0) {
        current.question_type = "true_false";
      } else if (opt.kind === "multiple_choice" && current.options.length === 0) {
        current.question_type = "multiple_choice";
      }
      current.options.push(opt);
      continue;
    }

    // Nếu câu Trả lời ngắn có 1 dòng chỉ chứa con số được highlight hoặc đánh dấu *
    if (
      current.options.length === 0 &&
      (hasNonEmptyTag(rawLine, "HL") || /^[*✓✔]/.test(clean)) &&
      normalizeShortNumeric(clean.replace(/^[*✓✔]\s*/, ""))
    ) {
      current.question_type = "short_answer";
      current.inlineAnswer = normalizeShortNumeric(clean.replace(/^[*✓✔]\s*/, ""));
      continue;
    }

    // Dòng nối tiếp của phương án cuối hoặc đề dẫn câu hỏi
    if (current.options.length > 0) {
      const lastOpt = current.options[current.options.length - 1];
      lastOpt.text = `${lastOpt.text} ${clean}`.trim();
    } else {
      current.textLines.push(preserveInlineStyleMarkers(rawLine));
    }
  }
  flushCurrent();

  // Hoàn thiện từng câu hỏi và đối chiếu đáp án theo thứ tự ưu tiên rõ ràng
  const finalized = [];

  for (const rq of rawQuestions) {
    let text = rq.textLines.join("\n").trim();
    if (!text) {
      if (rq.passage && rq.options.length >= 2) {
        text = `Chọn đáp án đúng cho vị trí (${rq.localNum}) trong đoạn văn.`;
      } else {
        continue;
      }
    }

    let qType = rq.question_type;
    if (rq.options.length === 4 && rq.options.every((o) => /^[a-d]$/.test(o.code))) {
      qType = "true_false";
    } else if (rq.options.length >= 2 && rq.options.every((o) => /^[A-D]$/.test(o.code))) {
      qType = "multiple_choice";
    } else if (rq.options.length === 0) {
      qType = "short_answer";
    }

    const scopedKey = `${qType}:${rq.localNum}`;
    const globalKey = `any:${rq.globalNum}`;
    const localAnyKey = `any:${rq.localNum}`;

    const extExplanation =
      externalKeys.explanations.get(scopedKey) ||
      (rawQuestions.filter((x) => x.localNum === rq.localNum).length === 1
        ? externalKeys.explanations.get(localAnyKey)
        : null) ||
      null;
    const explanation =
      rq.explanationLines.length > 0
        ? rq.explanationLines.join("\n").trim()
        : extExplanation;

    // --- PHẦN III: TRẢ LỜI NGẮN ---
    if (qType === "short_answer") {
      let shortAns = "";
      let answerSource = "missing";

      const tableVal =
        externalKeys.saAnswers.get(scopedKey) ||
        (rawQuestions.filter((x) => x.localNum === rq.localNum).length === 1
          ? externalKeys.saAnswers.get(localAnyKey)
          : "") ||
        externalKeys.saAnswers.get(globalKey) ||
        "";

      if (rq.inlineAnswer && normalizeShortNumeric(rq.inlineAnswer)) {
        shortAns = normalizeShortNumeric(rq.inlineAnswer);
        answerSource = "inline";
      } else if (tableVal) {
        shortAns = tableVal;
        answerSource = "answer_table";
      } else if (explanation) {
        const m = explanation.match(
          /(?:Kết\s*quả|Đáp\s*số|Đáp\s*án|Làm\s*tròn[^:]{0,40})\s*[:=]\s*\$?(-?[0-9]+(?:[.,][0-9]+)?)\$?/i
        );
        if (m && normalizeShortNumeric(m[1])) {
          shortAns = normalizeShortNumeric(m[1]);
          answerSource = "solution";
        } else {
          const countRes = explanation.match(/Có\s+(\d{1,2})\s+(?:phát\s*biểu|mệnh\s*đề|ý|nhận\s*định)\s+đúng/i);
          if (countRes && normalizeShortNumeric(countRes[1])) {
            shortAns = normalizeShortNumeric(countRes[1]);
            answerSource = "solution";
          }
        }
      }

      finalized.push({
        question_type: "short_answer",
        points: 0.5,
        passage: rq.passage || null,
        text,
        short_answer: shortAns,
        options: [],
        explanation: explanation || null,
        localImageBlob: rq.localImageBlob || null,
        localPreviewUrl: rq.localPreviewUrl || null,
        sourceMediaPath: rq.sourceMediaPath || null,
        image_note: rq.imageNote || null,
        imageNote: rq.imageNote || null,
        needsMathCheck: Boolean(rq.needsMathCheck),
        answerDetected: Boolean(shortAns),
        answerSource
      });
      continue;
    }

    // --- PHẦN II: ĐÚNG / SAI (4 Ý a, b, c, d) ---
    if (qType === "true_false") {
      if (rq.options.length !== 4) continue;
      const codes = ["a", "b", "c", "d"];
      let bools = [false, false, false, false];
      let answerSource = "missing";

      const tableTf =
        externalKeys.tfAnswers.get(scopedKey) ||
        (rawQuestions.filter((x) => x.localNum === rq.localNum).length === 1
          ? externalKeys.tfAnswers.get(localAnyKey)
          : null) ||
        externalKeys.tfAnswers.get(globalKey);

      const inlineTf = rq.inlineAnswer ? parseTrueFalseAnswerString(rq.inlineAnswer) : null;

      if (inlineTf) {
        bools = inlineTf;
        answerSource = "inline";
      } else if (tableTf) {
        bools = codes.map((c) => Boolean(tableTf[c]));
        answerSource = "answer_table";
      } else if (rq.options.some((o) => o.explicitTF !== null)) {
        bools = rq.options.map((o) => Boolean(o.explicitTF));
        answerSource = "inline";
      } else if (rq.options.some((o) => o.signals.asterisk)) {
        bools = rq.options.map((o) => Boolean(o.signals.asterisk));
        answerSource = "asterisk";
      } else if (rq.options.some((o) => o.signals.highlight)) {
        bools = rq.options.map((o) => Boolean(o.signals.highlight));
        answerSource = "highlight";
      } else if (rq.options.some((o) => o.signals.underline || o.signals.color)) {
        bools = rq.options.map((o) => Boolean(o.signals.underline || o.signals.color));
        answerSource = "style";
      } else if (explanation) {
        const tfMatches = Array.from(
          explanation.matchAll(/(?:^|\n)\s*([a-d])[\.\)]\s*(ĐÚNG|SAI|Đúng|Sai)\b/g)
        );
        if (tfMatches.length === 4) {
          const map = {};
          tfMatches.forEach((m) => {
            map[m[1].toLowerCase()] = /^Đ/i.test(m[2]);
          });
          bools = codes.map((c) => Boolean(map[c]));
          answerSource = "solution";
        }
      }

      finalized.push({
        question_type: "true_false",
        points: 1.0,
        passage: rq.passage || null,
        text,
        short_answer: null,
        options: rq.options.slice(0, 4).map((o, idx) => ({
          code: codes[idx],
          text: o.text,
          is_correct: bools[idx]
        })),
        explanation: explanation || null,
        localImageBlob: rq.localImageBlob || null,
        localPreviewUrl: rq.localPreviewUrl || null,
        sourceMediaPath: rq.sourceMediaPath || null,
        image_note: rq.imageNote || null,
        imageNote: rq.imageNote || null,
        needsMathCheck: Boolean(rq.needsMathCheck),
        answerDetected: answerSource !== "missing",
        answerSource
      });
      continue;
    }

    // --- PHẦN I: TRẮC NGHIỆM NHIỀU LỰA CHỌN (A, B, C, D) ---
    if (rq.options.length < 2) continue;
    let chosenCode = null;
    let answerSource = "missing";

    const tableMc =
      externalKeys.mcAnswers.get(scopedKey) ||
      (rawQuestions.filter((x) => x.localNum === rq.localNum).length === 1
        ? externalKeys.mcAnswers.get(localAnyKey)
        : null) ||
      externalKeys.mcAnswers.get(globalKey);

    const inlineLetter = rq.inlineAnswer?.match(/\b([A-D])\b/i)?.[1]?.toUpperCase();

    const starOpts = rq.options.filter((o) => o.signals.asterisk);
    const hlOpts = rq.options.filter((o) => o.signals.highlight);
    const ulOpts = rq.options.filter((o) => o.signals.underline);
    const clrOpts = rq.options.filter((o) => o.signals.color);
    const boldPrefixOpts = rq.options.filter((o) => o.signals.boldPrefix);
    const boldBodyOpts = rq.options.filter((o) => o.signals.boldBody);

    if (inlineLetter) {
      chosenCode = inlineLetter;
      answerSource = "inline";
    } else if (tableMc) {
      chosenCode = tableMc;
      answerSource = "answer_table";
    } else if (starOpts.length === 1) {
      chosenCode = starOpts[0].code;
      answerSource = "asterisk";
    } else if (hlOpts.length === 1) {
      chosenCode = hlOpts[0].code;
      answerSource = "highlight";
    } else if (ulOpts.length === 1) {
      chosenCode = ulOpts[0].code;
      answerSource = "style";
    } else if (clrOpts.length === 1) {
      chosenCode = clrOpts[0].code;
      answerSource = "style";
    } else if (boldPrefixOpts.length === 1) {
      chosenCode = boldPrefixOpts[0].code;
      answerSource = "style";
    } else if (boldBodyOpts.length === 1) {
      chosenCode = boldBodyOpts[0].code;
      answerSource = "style";
    } else if (explanation) {
      const m = explanation.match(/(?:Chọn|Đáp\s*án(?:\s*đúng)?(?:\s*là)?)\s*[:.]?\s*([A-D])\b/);
      if (m) {
        chosenCode = m[1].toUpperCase();
        answerSource = "solution";
      }
    }

    finalized.push({
      question_type: "multiple_choice",
      points: 0.25,
      passage: rq.passage || null,
      text,
      short_answer: null,
      options: rq.options.map((o, idx) => {
        const code = o.code || String.fromCharCode(65 + idx);
        return {
          code,
          text: o.text,
          is_correct: chosenCode ? code === chosenCode : false
        };
      }),
      explanation: explanation || null,
      localImageBlob: rq.localImageBlob || null,
      localPreviewUrl: rq.localPreviewUrl || null,
      sourceMediaPath: rq.sourceMediaPath || null,
      image_note: rq.imageNote || null,
      imageNote: rq.imageNote || null,
      needsMathCheck: Boolean(rq.needsMathCheck),
      answerDetected: Boolean(chosenCode),
      answerSource
    });
  }

  const countInlineMath = (str) => {
    const matches = String(str || "").match(/\$[^$]+\$/g);
    return matches ? matches.length : 0;
  };
  let mathCount = 0;
  for (const q of finalized) {
    mathCount += countInlineMath(q.text);
    mathCount += countInlineMath(q.explanation);
    for (const opt of q.options || []) {
      mathCount += countInlineMath(opt.text);
    }
  }

  const stats = {
    total: finalized.length,
    mc: finalized.filter((q) => q.question_type === "multiple_choice").length,
    tf: finalized.filter((q) => q.question_type === "true_false").length,
    sa: finalized.filter((q) => q.question_type === "short_answer").length,
    detectedAnswers: finalized.filter((q) => q.answerDetected).length,
    missingAnswers: finalized.filter((q) => !q.answerDetected).length,
    extractedFigures: finalized.filter((q) => Boolean(q.localImageBlob || q.localPreviewUrl)).length,
    mathCount,
    mathWarnings: finalized.filter((q) => Boolean(q.needsMathCheck)).length
  };

  return { questions: finalized, stats };
}
