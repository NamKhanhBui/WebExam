import { CANONICAL_THPT_SUBJECTS, normalizeSubjectName } from "../../api/_bulkAndScoreboardLogic.js";

function foldVietnamese(input) {
  return String(input || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

// Mẫu nhận diện tường minh trong tiêu đề / tên tệp
const EXPLICIT_SUBJECT_PATTERNS = [
  {
    subject: "Toán",
    patterns: [
      /\bmon\s+toan(?:\s+hoc)?\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\btoan(?:\s+hoc)?\b/i,
      /\btoan[\s_-]*(?:10|11|12|thpt|qg|202\d)\b/i
    ]
  },
  {
    subject: "Vật lí",
    patterns: [
      /\bmon\s+vat\s*l[iy]\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\bvat\s*l[iy]\b/i,
      /\bvat[\s_-]*l[iy](?:[\s_-]*(?:10|11|12|thpt|qg|202\d))?\b/i,
      /\bphysics\b/i
    ]
  },
  {
    subject: "Hóa học",
    patterns: [
      /\bmon\s+hoa(?:\s+hoc)?\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\bhoa(?:\s+hoc)?\b/i,
      /\bhoa[\s_-]*hoc\b/i,
      /\bchemistry\b/i
    ]
  },
  {
    subject: "Sinh học",
    patterns: [
      /\bmon\s+sinh(?:\s+hoc)?\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\bsinh(?:\s+hoc)?\b/i,
      /\bsinh[\s_-]*hoc\b/i,
      /\bbiology\b/i
    ]
  },
  {
    subject: "Lịch sử",
    patterns: [
      /\bmon\s+lich\s+su\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\blich\s+su\b/i,
      /\blich[\s_-]*su\b/i,
      /\bhistory\b/i
    ]
  },
  {
    subject: "Địa lí",
    patterns: [
      /\bmon\s+dia\s*l[iy]\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\bdia\s*l[iy]\b/i,
      /\bdia[\s_-]*l[iy]\b/i,
      /\bgeography\b/i
    ]
  },
  {
    subject: "Giáo dục kinh tế và pháp luật",
    patterns: [
      /\bgiao\s+duc\s+kinh\s+te\s+va\s+phap\s+luat\b/i,
      /\bkinh\s+te\s+(?:va\s+)?phap\s+luat\b/i,
      /\bgdkt\s*&?\s*pl\b/i,
      /\bktpl\b/i,
      /\bgdcd\b/i
    ]
  },
  {
    subject: "Tin học",
    patterns: [
      /\bmon\s+tin(?:\s+hoc)?\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\btin\s+hoc\b/i,
      /\btin[\s_-]*hoc\b/i,
      /\binformatics\b/i
    ]
  },
  {
    subject: "Tiếng Anh",
    patterns: [
      /\bmon\s+(?:tieng\s+anh|ngoai\s+ngu|anh\s+van)\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\b(?:tieng\s+anh|ngoai\s+ngu|english)\b/i,
      /\btieng[\s_-]*anh\b/i,
      /\benglish\b/i
    ]
  },
  {
    subject: "Công nghệ",
    patterns: [
      /\bmon\s+cong\s+nghe\b/i,
      /\bde\s+(?:thi|kiem\s+tra|on\s+tap|tham\s+khao|minh\s+hoa)[\s\w-]{0,30}\bcong\s+nghe\b/i,
      /\bcong[\s_-]*nghe\b/i
    ]
  }
];

// Bộ từ khóa chuyên ngành có độ phân biệt cao theo nội dung câu hỏi
const CONTENT_KEYWORDS = {
  "Toán": [
    { pattern: /\bham\s+so\b/g, weight: 2.5, label: "hàm số" },
    { pattern: /\btich\s+phan\b|\\int\b/g, weight: 3.5, label: "tích phân" },
    { pattern: /\bnguyen\s+ham\b/g, weight: 3.5, label: "nguyên hàm" },
    { pattern: /\bdao\s+ham\b|f'\(x\)/g, weight: 3, label: "đạo hàm" },
    { pattern: /\btiem\s+can\b/g, weight: 3.5, label: "tiệm cận" },
    { pattern: /\bcuc\s+(?:tri|dai|tieu)\b/g, weight: 2.5, label: "cực trị" },
    { pattern: /\bkhong\s+gian\s+oxyz\b|\bhe\s+truc\s+toa\s+do\s+oxy/g, weight: 4, label: "không gian Oxyz" },
    { pattern: /\bmat\s+phang\s*\([pqr]\)|\bduong\s+thang\s+d\b/g, weight: 2.5, label: "hình học giải tích" },
    { pattern: /\bhinh\s+chop\b|\blang\s+tru\b|\btu\s+dien\b/g, weight: 3, label: "hình học không gian" },
    { pattern: /\blogarit\b|\\log\b|\\ln\b/g, weight: 3, label: "logarit" },
    { pattern: /\bcap\s+so\s+(?:cong|nhan)\b/g, weight: 3.5, label: "cấp số" },
    { pattern: /\bxac\s+suat\b|\bkhong\s+gian\s+mau\b/g, weight: 2.5, label: "xác suất" },
    { pattern: /\bvecto\b|\\overrightarrow\b|\bvec\{/g, weight: 2.5, label: "vectơ" },
    { pattern: /\bbat\s+phuong\s+trinh\b|\bnghiem\s+thuc\b|\btap\s+xac\s+dinh\b/g, weight: 3, label: "phương trình/tập xác định" }
  ],
  "Vật lí": [
    { pattern: /\bdao\s+dong\s+dieu\s+hoa\b/g, weight: 4, label: "dao động điều hòa" },
    { pattern: /\bcon\s+lac\s+(?:lo\s+xo|don)\b/g, weight: 4, label: "con lắc" },
    { pattern: /\bsong\s+(?:co|am|dien\s+tu|dung|ngang|doc)\b/g, weight: 3.5, label: "sóng cơ/điện từ" },
    { pattern: /\btu\s+thong\b|\bcam\s+ung\s+tu\b|\bsuat\s+dien\s+dong\b/g, weight: 4, label: "điện từ học" },
    { pattern: /\bdien\s+xoay\s+chieu\b|\bcuong\s+do\s+dong\s+dien\b|\bdien\s+ap\s+hieu\s+dung\b/g, weight: 3.5, label: "dòng điện" },
    { pattern: /\bnhiet\s+dung\s+rieng\b|\bnhiet\s+nong\s+chay\b|\bnhiet\s+hoa\s+hoi\b/g, weight: 4, label: "vật lí nhiệt" },
    { pattern: /\bkhi\s+li\s+tuong\b|\bdang\s+nhiet\b|\bdang\s+ap\b|\bdang\s+tich\b/g, weight: 4, label: "khí lí tưởng" },
    { pattern: /\bhat\s+nhan\b|\bphong\s+xa\b|\bdo\s+hut\s+khoi\b|\bnang\s+luong\s+lien\s+ket\b/g, weight: 4, label: "vật lí hạt nhân" },
    { pattern: /\bquang\s+dien\b|\bbuoc\s+song\b|\btan\s+so\s+goc\b/g, weight: 3.5, label: "quang học/sóng" },
    { pattern: /\bgia\s+toc\s+trong\s+truong\b|\bluc\s+lo-ren-xo\b|\bluc\s+tu\b/g, weight: 3.5, label: "lực/trường" },
    { pattern: /\b(?:mev|tesla|hz|khz|mhz|j\/kg|m\/s2|m\/s\^2|ohm)\b/g, weight: 2.5, label: "đơn vị Vật lí" }
  ],
  "Hóa học": [
    { pattern: /\bester?\b|\blipit\b|\blipid\b|\bchat\s+beo\b|\bxa\s+phong\s+hoa\b/g, weight: 4, label: "ester - lipid" },
    { pattern: /\bcacbohidrat\b|\bcarbohydrate\b|\bglucozo\b|\bglucose\b|\bsaccarozo\b|\btinh\s+bot\b|\bxenlulozo\b/g, weight: 4, label: "carbohydrate" },
    { pattern: /\bamino\s+axit\b|\bamino\s+acid\b|\bpeptit\b|\bpeptide\b|\bamin\b|\banilin\b/g, weight: 4, label: "amine - amino acid" },
    { pattern: /\bpolime\b|\bpolymer\b|\btrung\s+hop\b|\btrung\s+ngung\b/g, weight: 3.5, label: "polymer" },
    { pattern: /\bpin\s+dien\s+hoa\b|\bdien\s+phan\b|\bthe\s+dien\s+cuc\b/g, weight: 4, label: "điện hóa học" },
    { pattern: /\bkim\s+loai\s+kiem\b|\bphuc\s+chat\b|\bphan\s+ung\s+trang\s+bac\b/g, weight: 4, label: "hóa vô cơ/phức chất" },
    { pattern: /\bdung\s+dich\s+(?:naoh|hcl|h2so4|agno3|koh|ba\(oh\)2|cu\(oh\)2)\b/g, weight: 4, label: "dung dịch hóa chất" },
    { pattern: /\bket\s+tua\b|\boxi\s+hoa\s*-\s*khu\b|\bso\s+mol\b|\bcong\s+thuc\s+phan\s+tu\b/g, weight: 3.5, label: "phản ứng hóa học" },
    { pattern: /\b(?:naoh|h2so4|agno3|ch3cooh|c2h5oh|fe2o3|cuso4|nh3)\b/g, weight: 3, label: "công thức hóa học" }
  ],
  "Sinh học": [
    { pattern: /\b(?:adn|dna|arn|rna|marn|mrna|tarn|trna)\b/g, weight: 4, label: "DNA/RNA" },
    { pattern: /\bnhiem\s+sac\s+the\b|\bnst\b/g, weight: 4, label: "nhiễm sắc thể" },
    { pattern: /\bdot\s+bien\s+gen\b|\bphien\s+ma\b|\bdich\s+ma\b|\bma\s+di\s+truyen\b/g, weight: 4, label: "di truyền phân tử" },
    { pattern: /\balen\b|\ballele\b|\bkieu\s+gen\b|\bkieu\s+hinh\b|\bphep\s+lai\b/g, weight: 4, label: "di truyền học" },
    { pattern: /\bquan\s+the\b|\bquan\s+xa\b|\bhe\s+sinh\s+thai\b|\bchuoi\s+thuc\s+an\b/g, weight: 3.5, label: "sinh thái học" },
    { pattern: /\bchon\s+loc\s+tu\s+nhien\b|\btien\s+hoa\b|\bloai\s+moi\b/g, weight: 3.5, label: "tiến hóa" },
    { pattern: /\bquang\s+hop\b|\bho\s+hap\s+te\s+bao\b|\bgiam\s+phan\b|\bnguyen\s+phan\b/g, weight: 3.5, label: "sinh học tế bào" }
  ],
  "Lịch sử": [
    { pattern: /\bchien\s+tranh\s+the\s+gioi\b|\bchien\s+tranh\s+lanh\b/g, weight: 4, label: "Chiến tranh thế giới/lạnh" },
    { pattern: /\bcach\s+mang\s+thang\s+tam\b|\bdien\s+bien\s+phu\b/g, weight: 4, label: "Cách mạng/Điện Biên Phủ" },
    { pattern: /\bkhang\s+chien\s+chong\s+(?:phap|my)\b/g, weight: 4, label: "kháng chiến" },
    { pattern: /\bhiep\s+dinh\s+(?:gio-ne-vo|giơ-ne-vơ|geneva|pa-ri|paris)\b/g, weight: 4, label: "hiệp định lịch sử" },
    { pattern: /\blien\s+hop\s+quoc\b|\basean\b|\bcong\s+cuoc\s+doi\s+moi\b/g, weight: 3, label: "lịch sử hiện đại" },
    { pattern: /\bthuc\s+dan\s+phap\b|\bde\s+quoc\s+my\b|\bphong\s+trao\s+dan\s+toc\b|\bnguyen\s+ai\s+quoc\b/g, weight: 3.5, label: "lịch sử Việt Nam" }
  ],
  "Địa lí": [
    { pattern: /\bdong\s+bang\s+song\s+(?:hong|cuu\s+long)\b/g, weight: 4, label: "đồng bằng Việt Nam" },
    { pattern: /\btay\s+nguyen\b|\bduyen\s+hai\s+nam\s+trung\s+bo\b|\bdong\s+nam\s+bo\b|\btrung\s+du\s+va\s+mien\s+nui\b/g, weight: 4, label: "vùng kinh tế Địa lí" },
    { pattern: /\bgio\s+mua\b|\bnhiet\s+doi\s+am\s+gio\s+mua\b|\bkhi\s+hau\s+nhiet\s+doi\b/g, weight: 4, label: "khí hậu/gió mùa" },
    { pattern: /\batlat\b|\bdo\s+thi\s+hoa\b|\bmat\s+do\s+dan\s+so\b|\bco\s+cau\s+dan\s+so\b/g, weight: 3.5, label: "địa lí dân cư" },
    { pattern: /\blanh\s+hai\b|\bvung\s+dac\s+quyen\s+kinh\s+te\b|\bcay\s+cong\s+nghiep\s+lau\s+nam\b/g, weight: 4, label: "địa lí tự nhiên/kinh tế" }
  ],
  "Giáo dục kinh tế và pháp luật": [
    { pattern: /\blam\s+phat\b|\bthat\s+nghiep\b|\bngan\s+sach\s+nha\s+nuoc\b/g, weight: 4, label: "kinh tế vĩ mô" },
    { pattern: /\bquyen\s+va\s+nghia\s+vu\s+cong\s+dan\b|\bbinh\s+dang\s+truoc\s+phap\s+luat\b/g, weight: 4, label: "pháp luật công dân" },
    { pattern: /\bhien\s+phap\b|\bphap\s+luat\s+quoc\s+te\b|\ban\s+sinh\s+xa\s+hoi\b/g, weight: 3.5, label: "Hiến pháp/An sinh" },
    { pattern: /\btang\s+truong\s+kinh\s+te\b|\bhoi\s+nhap\s+kinh\s+te\b|\bso\s+huu\s+tri\s+tue\b|\bdoanh\s+nghiep\b/g, weight: 3, label: "kinh tế & pháp luật" }
  ],
  "Tin học": [
    { pattern: /\bthuat\s+toan\b|\bngon\s+ngu\s+lap\s+trinh\b|\bpython\b/g, weight: 4, label: "thuật toán/lập trình" },
    { pattern: /\b(?:html|css|sql)\b|\bselect\s+.+\s+from\b/g, weight: 4, label: "HTML/CSS/SQL" },
    { pattern: /\bco\s+so\s+du\s+lieu\b|\bkhoa\s+chinh\b|\bkhoa\s+ngoai\b/g, weight: 4, label: "cơ sở dữ liệu" },
    { pattern: /\bmang\s+may\s+tinh\b|\bgiao\s+thuc\s+tcp\/ip\b|\bdia\s+chi\s+ip\b|\bhe\s+dieu\s+hanh\b/g, weight: 4, label: "mạng máy tính/HĐH" }
  ],
  "Tiếng Anh": [
    { pattern: /\bread\s+the\s+following\b/g, weight: 5, label: "Read the following" },
    { pattern: /\bmark\s+the\s+letter\s+a\s*,?\s*b\s*,?\s*c\b/g, weight: 5, label: "Mark the letter A, B, C, or D" },
    { pattern: /\bwhich\s+of\s+the\s+following\b|\baccording\s+to\s+the\s+(?:passage|paragraph)\b/g, weight: 4.5, label: "English reading comprehension" },
    { pattern: /\bclosest\s+in\s+meaning\b|\bopposite\s+in\s+meaning\b|\bunderlined\s+part\b/g, weight: 4.5, label: "English vocabulary/pronunciation" },
    { pattern: /\bnumbered\s+blanks?\b|\banswer\s+sheet\b|\bbest\s+fits\b|\bparagraph\s+\d\b/g, weight: 4, label: "English exam phrasing" },
    { pattern: /\b(?:therefore|however|although|because|between|different|important|environment|education|students)\b/g, weight: 1.5, label: "English vocabulary" }
  ],
  "Công nghệ": [
    { pattern: /\bban\s+ve\s+ky\s+thuat\b|\bhinh\s+chieu\s+vuong\s+goc\b/g, weight: 4, label: "bản vẽ kỹ thuật" },
    { pattern: /\bmach\s+dien\s+xoay\s+chieu\s+ba\s+pha\b|\bdong\s+co\s+khong\s+dong\s+bo\b|\bhe\s+thong\s+dien\s+quoc\s+gia\b/g, weight: 4, label: "kỹ thuật điện" },
    { pattern: /\blinh\s+kien\s+dien\s+tu\b|\btranzito\b|\btransistor\b|\bcong\s+logic\b|\bvi\s+dieu\s+khien\b/g, weight: 4, label: "điện tử/vi điều khiển" },
    { pattern: /\bgia\s+cong\s+co\s+khi\b|\btrong\s+trot\b|\bchan\s+nuoi\b|\bthuy\s+san\b|\blam\s+nghiep\b/g, weight: 3.5, label: "công nghệ cơ khí/nông lâm ngư" }
  ]
};

function countMatches(text, regex) {
  const cloned = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  const matches = text.match(cloned);
  return matches ? matches.length : 0;
}

/**
 * Tự động nhận diện môn học của đề thi dựa trên tiêu đề, tên tệp và nội dung câu hỏi.
 */
export function detectExamSubject({ title = "", fileName = "", questions = [], rawText = "" } = {}) {
  const headerFolded = foldVietnamese(`${title} ${fileName}`);

  // 1. Kiểm tra tín hiệu tường minh trong tiêu đề / tên tệp
  let titleSubject = null;
  for (const entry of EXPLICIT_SUBJECT_PATTERNS) {
    if (entry.patterns.some((re) => re.test(headerFolded))) {
      titleSubject = entry.subject;
      break;
    }
  }

  // 2. Gom mẫu nội dung từ câu hỏi (tối đa 25 câu đầu để nhanh và chính xác)
  const sampleParts = [];
  if (rawText) sampleParts.push(String(rawText).slice(0, 8000));
  if (Array.isArray(questions)) {
    questions.slice(0, 25).forEach((q) => {
      if (q?.passage) sampleParts.push(String(q.passage).slice(0, 1200));
      if (q?.text) sampleParts.push(String(q.text).slice(0, 600));
      if (Array.isArray(q?.options)) {
        q.options.forEach((opt) => {
          if (opt?.text) sampleParts.push(String(opt.text).slice(0, 200));
        });
      }
    });
  }
  const contentFolded = foldVietnamese(sampleParts.join("\n"));

  const scores = {};
  const evidenceBySubject = {};

  for (const subject of CANONICAL_THPT_SUBJECTS) {
    scores[subject] = 0;
    evidenceBySubject[subject] = [];
  }

  if (contentFolded.trim().length > 0) {
    for (const [subject, rules] of Object.entries(CONTENT_KEYWORDS)) {
      for (const rule of rules) {
        const hits = countMatches(contentFolded, rule.pattern);
        if (hits > 0) {
          // Giới hạn đóng góp của 1 từ khóa lặp lại quá nhiều lần (cap ở 3 lần)
          scores[subject] += Math.min(3, hits) * rule.weight;
          evidenceBySubject[subject].push(rule.label);
        }
      }
    }
  }

  const ranked = Object.entries(scores)
    .map(([subject, score]) => ({ subject, score }))
    .sort((a, b) => b.score - a.score);

  const top = ranked[0] || { subject: null, score: 0 };
  const second = ranked[1] || { subject: null, score: 0 };

  const contentStrong = top.score >= 8 && top.score >= second.score * 1.5;
  const contentMedium = top.score >= 4 && top.score >= second.score * 1.35;

  // Nếu nội dung câu hỏi rất rõ ràng (strong) thì ưu tiên nội dung thật của đề
  // (chống trường hợp đổi tên file giả mạo môn khác)
  if (contentStrong) {
    return {
      detectedSubject: top.subject,
      confidence: "high",
      score: Math.round(top.score * 10) / 10,
      secondScore: Math.round(second.score * 10) / 10,
      evidence: evidenceBySubject[top.subject].slice(0, 5),
      source: titleSubject === top.subject ? "both" : "content"
    };
  }

  if (titleSubject) {
    const corroborated = top.subject === titleSubject && top.score >= 3;
    return {
      detectedSubject: titleSubject,
      confidence: corroborated ? "high" : "medium",
      score: Math.round((top.subject === titleSubject ? top.score + 6 : 6) * 10) / 10,
      secondScore: Math.round(second.score * 10) / 10,
      evidence: corroborated
        ? [`Tiêu đề/tên tệp`, ...evidenceBySubject[titleSubject].slice(0, 4)]
        : [`Tiêu đề/tên tệp`],
      source: corroborated ? "both" : "title"
    };
  }

  if (contentMedium) {
    return {
      detectedSubject: top.subject,
      confidence: "medium",
      score: Math.round(top.score * 10) / 10,
      secondScore: Math.round(second.score * 10) / 10,
      evidence: evidenceBySubject[top.subject].slice(0, 5),
      source: "content"
    };
  }

  return {
    detectedSubject: null,
    confidence: "low",
    score: Math.round(top.score * 10) / 10,
    secondScore: Math.round(second.score * 10) / 10,
    evidence: [],
    source: "none"
  };
}

/**
 * Kiểm tra xem giáo viên có được phép ra đề / nạp đề này hay không dựa trên:
 * 1. Bộ môn được phân công (`assignedSubjects`, null nếu là Admin).
 * 2. Môn học hệ thống tự động nhận diện từ tên đề, tên tệp và nội dung câu hỏi.
 */
export function validateTeacherExamSubject({
  assignedSubjects = null,
  selectedSubject = "",
  title = "",
  fileName = "",
  questions = [],
  rawText = ""
} = {}) {
  const detection = detectExamSubject({ title, fileName, questions, rawText });
  const normalizedSelected = normalizeSubjectName(selectedSubject) || "";

  // Quản trị viên (assignedSubjects === null): không bị giới hạn môn, chỉ gợi ý môn nhận diện được
  if (assignedSubjects === null) {
    return {
      allowed: true,
      detection,
      suggestedSubject: detection.detectedSubject || normalizedSelected || "",
      reason: ""
    };
  }

  const allowedList = Array.isArray(assignedSubjects)
    ? assignedSubjects.map((s) => normalizeSubjectName(s)).filter(Boolean)
    : [];

  if (allowedList.length === 0) {
    return {
      allowed: false,
      detection,
      suggestedSubject: "",
      reason:
        "Tài khoản giáo viên chưa được phân công bộ môn phụ trách. Liên hệ Quản trị viên để được gán môn học trước khi ra đề."
    };
  }

  if (normalizedSelected && !allowedList.includes(normalizedSelected)) {
    return {
      allowed: false,
      detection,
      suggestedSubject: allowedList[0],
      reason: `Bạn chỉ được phân công ra đề môn ${allowedList.join(", ")}. Không thể chọn môn ${normalizedSelected}.`
    };
  }

  if (
    detection.detectedSubject &&
    (detection.confidence === "high" || detection.confidence === "medium") &&
    !allowedList.includes(detection.detectedSubject)
  ) {
    const evidenceText =
      detection.evidence.length > 0 ? ` (dấu hiệu: ${detection.evidence.slice(0, 3).join(", ")})` : "";
    return {
      allowed: false,
      detection,
      suggestedSubject: "",
      reason: `Hệ thống tự động nhận diện đề thi này thuộc môn ${detection.detectedSubject}${evidenceText}. Bạn chỉ được phép ra đề môn ${allowedList.join(", ")}.`
    };
  }

  // Nếu giáo viên phụ trách nhiều môn và đề khớp 1 môn trong danh sách được phép -> gợi ý tự chọn môn đó
  const suggestedSubject =
    detection.detectedSubject && allowedList.includes(detection.detectedSubject)
      ? detection.detectedSubject
      : normalizedSelected || allowedList[0];

  return {
    allowed: true,
    detection,
    suggestedSubject,
    reason: ""
  };
}
