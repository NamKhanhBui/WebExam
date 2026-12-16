import { GoogleGenAI } from "@google/genai";
import {
  ApiAuthError,
  verifyAuthUser,
  requireRole,
  hasServiceAccount,
  getAdminAccessToken,
  firestoreGetDoc,
  firestoreCommitWrites,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import { sanitizePromptFileName } from "./_mediaSecurityLogic.js";
import { repairJsonEscapedLatex } from "./_latexRepair.js";
import { stripVariationMarkdownTable } from "../src/utils/pdfAiChunking.js";
import {
  AI_PARSER_RATE_LIMIT,
  hashScopedKey,
  evaluateRateLimitWindow,
  computeNextRateLimitRecord,
  createInMemoryRateLimitCache
} from "./_rateLimitLogic.js";

const aiParserRateLimitCache = createInMemoryRateLimitCache({
  ttlMs: AI_PARSER_RATE_LIMIT.memCacheTtlMs,
  maxEntries: 500
});

// Nhớ tạm các model vừa báo hết hạn mức 429 trong container đang ấm (10 phút) để chuyển ngay sang model còn quota trong 0ms
const EXHAUSTED_MODELS = new Map();
const EXHAUSTED_MODEL_TTL_MS = 10 * 60 * 1000;

async function enforceAiParserRateLimit(authUser) {
  const nowMs = Date.now();
  const projectId = authUser.projectId || "default";
  const docId = hashScopedKey("ai_parse", projectId, [authUser.uid]);
  const cachedRecord = aiParserRateLimitCache.get(docId, nowMs);

  if (cachedRecord) {
    const cachedEval = evaluateRateLimitWindow(cachedRecord, nowMs, AI_PARSER_RATE_LIMIT);
    if (!cachedEval.allowed) return cachedEval;
  }

  let currentRecord = cachedRecord;
  let adminToken = "";
  if (hasServiceAccount()) {
    try {
      adminToken = await getAdminAccessToken();
      const snap = await firestoreGetDoc(projectId, `rate_limits/${docId}`, adminToken);
      currentRecord = snap.exists ? snap.data : null;
    } catch (err) {
      console.error("[parse-pdf-ai] rate-limit read failed:", err?.message || err);
    }
  }

  const evalResult = evaluateRateLimitWindow(currentRecord, nowMs, AI_PARSER_RATE_LIMIT);
  if (!evalResult.allowed) {
    aiParserRateLimitCache.set(docId, currentRecord, nowMs);
    return evalResult;
  }

  const nextRecord = computeNextRateLimitRecord(currentRecord, {
    outcome: "other_attempt",
    nowMs,
    config: AI_PARSER_RATE_LIMIT
  });
  aiParserRateLimitCache.set(docId, nextRecord, nowMs);

  if (adminToken) {
    try {
      await firestoreCommitWrites(
        projectId,
        [
          {
            update: {
              name: firestoreDocName(projectId, `rate_limits/${docId}`),
              fields: toFirestoreFields(nextRecord)
            }
          }
        ],
        adminToken
      );
    } catch (err) {
      console.error("[parse-pdf-ai] rate-limit write failed:", err?.message || err);
    }
  }

  return evalResult;
}

const EXAM_JSON_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question_type: {
            type: "string",
            enum: ["multiple_choice", "true_false", "short_answer"]
          },
          question_number: { type: ["integer", "null"] },
          passage: { type: ["string", "null"] },
          text: { type: "string" },
          options: {
            type: "array",
            items: {
              type: "object",
              properties: {
                code: { type: "string" },
                text: { type: "string" },
                is_correct: { type: "boolean" }
              },
              required: ["code", "text", "is_correct"]
            }
          },
          short_answer: { type: ["string", "null"] },
          explanation: { type: ["string", "null"] },
          image_note: { type: ["string", "null"] },
          figure_box: {
            type: ["object", "null"],
            properties: {
              page: { type: "integer" },
              ymin: { type: "number" },
              xmin: { type: "number" },
              ymax: { type: "number" },
              xmax: { type: "number" }
            },
            required: ["page", "ymin", "xmin", "ymax", "xmax"]
          },
          answer_detected: { type: "boolean" }
        },
        required: ["question_type", "text", "options", "answer_detected"]
      }
    },
    answer_key: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question_type: {
            type: "string",
            enum: ["multiple_choice", "true_false", "short_answer"]
          },
          question_number: { type: "integer" },
          mc_answer: { type: ["string", "null"] },
          tf_answers: {
            type: ["object", "null"],
            properties: {
              a: { type: ["boolean", "null"] },
              b: { type: ["boolean", "null"] },
              c: { type: ["boolean", "null"] },
              d: { type: ["boolean", "null"] }
            }
          },
          short_answer: { type: ["string", "null"] },
          explanation: { type: ["string", "null"] }
        },
        required: ["question_type", "question_number"]
      }
    },
    last_context: {
      type: ["object", "null"],
      properties: {
        mode: { type: "string", enum: ["questions", "answer_key"] },
        question_type: {
          type: "string",
          enum: ["multiple_choice", "true_false", "short_answer"]
        },
        question_number: { type: ["integer", "null"] }
      }
    }
  },
  required: ["questions", "answer_key"]
};

const EXTRACTION_PROMPT = `Bạn là chuyên gia số hóa đề thi THPT Việt Nam theo Chương trình GDPT 2018 (Toán, Vật lí, Hóa học, Sinh học, Tiếng Anh...).
Hãy đọc kỹ TẤT CẢ các trang của tài liệu đính kèm (kể cả trang ảnh chụp/render từ PDF, công thức MathType, bảng biểu, hình vẽ, bảng đáp án cuối đề và lời giải chi tiết) và trích xuất toàn bộ câu hỏi thành JSON chuẩn theo schema.

Quy tắc BẮT BUỘC:
1. Phân loại đúng 3 phần:
   - Phần I (4 lựa chọn A, B, C, D): question_type = "multiple_choice", options gồm 4 phần tử code "A", "B", "C", "D".
   - Phần II (Đúng/Sai 4 ý a, b, c, d): question_type = "true_false", options gồm 4 phần tử code "a", "b", "c", "d", is_correct = true nếu ý đó Đúng, false nếu Sai.
   - Phần III (Trả lời ngắn): question_type = "short_answer", options = [], short_answer CHỈ ghi phần số tối đa 4 ký tự, BẮT BUỘC bỏ đơn vị đo phía sau (VD: "0,04 s" -> "0,04", "144 cm/s" -> "144", "0,48 μm" -> "0,48", "7,35", "-2,5", dùng dấu phẩy thập phân kiểu Việt Nam nếu có). Lưu ý: nếu 1 câu nằm trong Phần III có liệt kê các phát biểu a), b), c), d) rồi hỏi "số phát biểu đúng là bao nhiêu?" thì vẫn là "short_answer" (giữ các ý a..d trong text, options = []).
   - Bỏ qua hoàn toàn các trang/mục KHÔNG phải câu hỏi trắc nghiệm GDPT 2018: Công văn giới thiệu, Cấu trúc đề, Ma trận đề, Bản đặc tả, Mục lục "NỘI DUNG ÔN TẬP", số trang chân trang, và PHẦN IV TỰ LUẬN (không có đáp án trắc nghiệm/trả lời ngắn).
   - BẮT BUỘC điền đúng question_number (số thứ tự câu trong từng phần, VD: Phần I Câu 1 -> 1, Phần II Câu 1 -> 1, Phần III Câu 1 -> 1) cho MỌI phần tử trong cả questions và answer_key để hệ thống ghép đáp án xuyên trang chính xác.
   - KHÔNG lặp lại tiền tố đánh số "Câu 1.", "Câu 15.", "Câu 2:" ở đầu trường text (chỉ ghi nội dung đề bài; số thứ tự câu ghi vào trường question_number).
2. Định dạng công thức Toán/Lí/Hóa chuẩn KaTeX (đặc biệt các ký hiệu MathType THPT Việt Nam):
   - Bọc MỌI công thức, ký hiệu, phân số, lũy thừa, chỉ số, căn thức, vectơ, tập hợp số, tích phân, công thức hóa học trong dấu $...$ (VD: $\\mathbb{R}$, $\\mathbb{N}$, $\\log_3(x-1)=1$, $\\overrightarrow{AB}$, $\\vec{a} = (4;-1;1)$, $\\frac{-x-3}{x-1}$, $\\sqrt[3]{x^3+3x^2-2}$, $\\text{Fe}_2\\text{O}_3$, $10^{-6}$).
   - Hệ phương trình / hàm nhiều công thức ngoặc nhọn: dùng $\\begin{cases} x+y=2 \\\\ x-y=0 \\end{cases}$.
   - Phương trình "hoặc" ngoặc vuông đầu dòng: dùng $\\left[ \\begin{aligned} x=1 \\\\ x=2 \\end{aligned} \\right.$.
   - Hình học & Giải tích: vectơ $\\overrightarrow{AB}$, độ dài $|\\overrightarrow{MA}+\\overrightarrow{MB}+\\overrightarrow{MC}|$, góc $\\widehat{ABC}$ hoặc $(\\overrightarrow{AD}, \\overrightarrow{GE})$, cung lượng giác $\\overset{\\frown}{AB}$, giới hạn một bên $\\lim_{x \\to 1^+}$, tích phân xác định $\\int_{a}^{b} f(x)\\,dx$.
   - Vật lí & Hóa học: đồng vị hạt nhân $^{235}_{92}\\text{U}$, phương trình phản ứng có điều kiện $\\xrightarrow{t^\\circ,\\,\\text{xt}}$.
   - Không bỏ sót công thức nào ở cả đề bài lẫn phương án A, B, C, D, a), b), c), d).
3. Bảng số liệu & bảng tần số ghép nhóm (KHÔNG phải bảng biến thiên / bảng xét dấu):
   - Khi câu hỏi chứa bảng số liệu thống kê, bảng tần số ghép nhóm, bảng giá trị (nhiều dòng/cột chữ và số), BẮT BUỘC trích xuất thành bảng Markdown chuẩn ngay trong trường text (có dòng tiêu đề, dòng phân cách |---|---| và các dòng dữ liệu), giữ nguyên công thức KaTeX trong từng ô (VD: $| [40;50) | [50;60) | [60;70) |$).
   - Nếu trong ô bảng có dấu giá trị tuyệt đối, viết $\\lvert x \\rvert$ thay vì ký tự | để không phá cấu trúc cột bảng.
   - Với bảng số liệu thuần chữ/số đã trích thành Markdown table đầy đủ, KHÔNG cần cắt ảnh (đặt figure_box = null trừ khi câu hỏi còn kèm thêm hình vẽ/biểu đồ riêng).
   - TUYỆT ĐỐI KHÔNG vẽ lại Bảng biến thiên (có hàng $x, y', y$ và mũi tên lên/xuống) hay Bảng xét dấu đạo hàm thành bảng Markdown trong trường text — thay vào đó chỉ giữ lời dẫn câu hỏi và trả figure_box bao trọn Bảng biến thiên gốc trong đề để hệ thống cắt ảnh gốc.
4. Hình vẽ minh họa, đồ thị, biểu đồ cột & BẢNG BIẾN THIÊN:
   - Khi câu hỏi có hình vẽ, đồ thị hàm số, BẢNG BIẾN THIÊN (có mũi tên lên/xuống), bảng xét dấu đạo hàm, biểu đồ cột, hình học không gian, hình phẳng, mạch điện hoặc sơ đồ: BẮT BUỘC trả tọa độ khung bao figure_box theo hệ quy chiếu chuẩn 0..1000: { page, ymin, xmin, ymax, xmax } để cắt trực tiếp hình/bảng biến thiên có sẵn trong đề, KHÔNG vẽ lại bằng Markdown hay ASCII art vào trường text.
   - Giá trị "page" BẮT BUỘC là số trang thực tế được ghi ở nhãn "--- TRANG N ---" ngay phía trên ảnh trang chứa hình vẽ đó (hoặc số trang 1-based của PDF).
   - Khung figure_box phải bao trọn toàn bộ hình vẽ/bảng biến thiên/biểu đồ gồm cả viền bảng, nhãn trục tọa độ ($Ox, Oy$), tiêu đề biểu đồ, tên đỉnh ($S, A, B, C, D...$), ký hiệu thông số, nhưng BẮT BUỘC đặt ymin và ymax nằm gọn trong khoảng trắng sát mép hình/viền bảng — TUYỆT ĐỐI KHÔNG chườm lên dòng đề bài phía trên (VD: "Cho hàm số... có bảng biến thiên như sau:") hay dòng câu hỏi / phương án phía dưới (VD: "Giá trị cực đại của hàm số là:").
   - ĐẶC BIỆT: Nếu câu hỏi có 4 hình vẽ/đồ thị nằm ở 4 phương án A, B, C, D (VD: "Hình vẽ nào dưới đây là đồ thị của hàm số..."), hãy đặt figure_box bao trọn CẢ 4 HÌNH kèm nhãn A., B., C., D. của chúng, và điền text cho 4 options lần lượt là "Hình A", "Hình B", "Hình C", "Hình D".
   - Đồng thời ghi mô tả ngắn vào image_note (VD: "Bảng biến thiên hàm số y = f(x)", "Đồ thị hàm số bậc ba trên mặt phẳng Oxy"). Không vẽ ASCII art vào text.
   - Nếu câu hỏi không có hình vẽ/bảng biến thiên/biểu đồ, đặt figure_box = null và image_note = null.
5. Nhận diện MỌI DẠNG ĐÁP ÁN (cả trong đề lẫn bảng đáp án / lời giải ở các trang cuối):
   - Dạng A (Đáp án đánh dấu trực tiếp trong câu hỏi): dấu * trước phương án (*A., A.*), highlight/tô màu nền, gạch chân chữ cái A/B/C/D, in đậm hoặc đổi màu chữ (đỏ/xanh) riêng cho 1 phương án, khoanh tròn đáp án, dòng "Đáp án: B" / "Chọn C" / "ĐS: 7,35" ngay dưới câu hỏi, hoặc ghi "(Đ)"/"(S)"/"Đúng"/"Sai" cuối mỗi ý a), b), c), d) ở Phần II. Khi thấy các dấu hiệu này, đặt answer_detected = true và điền đúng is_correct hoặc short_answer ngay trong questions.
   - Dạng B (BẢNG ĐÁP ÁN riêng ở trang cuối — VD: bảng ngang "Câu 1..10 / Đáp án C A D...", bảng dọc, danh sách "1.A 2.B 3.C...", bảng Phần II "Câu 1 | Đúng | Sai | Đúng | Sai", "Đ-S-Đ-S", hoặc dạng liệt kê "a b c d" mà các chữ cái ĐÚNG được tô màu/đóng khung còn chữ cái không tô/không đóng khung là SAI, bảng Phần III "Câu 1: 1,08 | Câu 2: 119"): KHÔNG tạo câu hỏi mới vào questions (để questions = [] nếu trang chỉ có đáp án), mà trích xuất TẤT CẢ vào mảng answer_key với đúng { question_type, question_number, mc_answer / tf_answers / short_answer }.
   - Dạng C (Mục ĐÁP ÁN VÀ LỜI GIẢI CHI TIẾT / HƯỚNG DẪN GIẢI riêng ở các trang cuối — VD: "Câu 1. Từ bảng biến thiên... Chọn A.", "Câu 1. a) Sai... b) Đúng...", "Câu 1. Đáp án: 750. Lời giải..."): KHÔNG tạo câu hỏi mới vào questions, mà trích xuất vào answer_key gồm đúng đáp án (mc_answer / tf_answers / short_answer) VÀ tóm tắt lời giải vào trường explanation (giữ công thức LaTeX $...$). Bỏ qua lời giải của Phần IV Tự luận.
   - Với câu hỏi chưa có đáp án trên cùng trang (vì đáp án nằm ở trang cuối của tệp), đặt answer_detected = false trong questions (hệ thống sẽ tự ghép từ answer_key của các trang cuối).
   - Điền last_context là trạng thái ở cuối trang cuối cùng của lượt này ({ mode: "questions" | "answer_key", question_type, question_number }) để lượt kế tiếp biết ngữ cảnh nối tiếp nếu 1 câu (hoặc lời giải 1 câu Phần II) bị tách ngang sang trang sau.
6. Đoạn văn đọc hiểu / bài điền từ (Reading Passage, Advertisement, Leaflet... trong môn Tiếng Anh / Ngữ văn):
   - Nếu nhiều câu hỏi dùng chung 1 đoạn văn (VD: "Read the following passage... from 1 to 10"), BẮT BUỘC chép đầy đủ toàn bộ đoạn văn đó vào trường passage của TỪNG câu hỏi thuộc phạm vi đó để khi học sinh làm bài luôn nhìn thấy đoạn văn.
   - ĐẶC BIỆT QUAN TRỌNG (định dạng in đậm và gạch chân): BẮT BUỘC giữ nguyên các từ, cụm từ, ký hiệu vị trí ([I], [II], [III], [IV]) hoặc câu được in đậm bằng **...** và được gạch chân bằng <u>...</u> (nếu vừa in đậm vừa gạch chân thì viết **<u>...</u>**) trong CẢ trường passage lẫn trường text của câu hỏi — đặc biệt cho dạng bài Tiếng Anh tìm từ đồng nghĩa (closest in meaning), trái nghĩa (OPPOSITE in meaning), từ quy chiếu (refers to) và câu gạch chân cần diễn giải lại (paraphrases the underlined sentence).`;

function sanitizeShort(val) {
  if (val === null || val === undefined) return "";
  const cleaned = String(val).replace(/\$/g, "").trim();
  if (!cleaned) return "";
  const numMatch = cleaned.match(/^-?[0-9]+(?:[.,][0-9]+)?/);
  if (numMatch) return numMatch[0].slice(0, 4);
  return cleaned.replace(/\s+/g, "").replace(/\.$/, "").slice(0, 4);
}

function sanitizeFigureBox(box, allowedPages = null) {
  if (!box || typeof box !== "object") return null;
  let page = Math.floor(Number(box.page));
  const ymin = Number(box.ymin);
  const xmin = Number(box.xmin);
  const ymax = Number(box.ymax);
  const xmax = Number(box.xmax);
  if (
    !Number.isFinite(page) ||
    page < 1 ||
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null;
  }
  if (Array.isArray(allowedPages) && allowedPages.length > 0 && !allowedPages.includes(page)) {
    // Nếu AI trả chỉ số trang tương đối (1..batchLen) thay vì số trang thực tế, ánh xạ lại đúng số trang PDF
    if (page >= 1 && page <= allowedPages.length) {
      page = allowedPages[page - 1];
    } else if (allowedPages.length === 1) {
      page = allowedPages[0];
    }
  }
  const cYmin = Math.max(0, Math.min(1000, ymin));
  const cXmin = Math.max(0, Math.min(1000, xmin));
  const cYmax = Math.max(0, Math.min(1000, ymax));
  const cXmax = Math.max(0, Math.min(1000, xmax));
  if (cYmax - cYmin < 15 || cXmax - cXmin < 15) return null;
  return { page, ymin: cYmin, xmin: cXmin, ymax: cYmax, xmax: cXmax };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức gửi yêu cầu không được hỗ trợ." });
  }

  let authUser;
  try {
    authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["teacher"],
      "Chỉ tài khoản Giáo viên mới có quyền dùng trình đọc đề AI để tạo hoặc nhập đề thi. Quản trị viên chỉ có quyền xem."
    );
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(401).json({
      error: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục."
    });
  }

  const aiRateCheck = await enforceAiParserRateLimit(authUser);
  if (!aiRateCheck.allowed) {
    if (typeof res.setHeader === "function") {
      res.setHeader("Retry-After", String(aiRateCheck.retryAfterSeconds));
    }
    return res.status(429).json({
      code: "AI_RATE_LIMITED",
      retry_after: aiRateCheck.retryAfterSeconds,
      error: "Bạn đã gửi quá nhiều lượt đọc đề AI trong 15 phút. Vui lòng đợi ít phút rồi thử lại."
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "Trình đọc đề AI chưa được kích hoạt trên máy chủ. Liên hệ Quản trị viên để cấu hình."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const {
      fileBase64,
      mimeType = "application/pdf",
      fileName: rawFileName = "de-thi.pdf",
      pageImages = null,
      previousContext = null
    } = body;
    const fileName = sanitizePromptFileName(rawFileName, "de-thi.pdf");

    const allowedImageMimes = new Set(["image/png", "image/jpeg", "image/webp"]);
    const allowedMimes = new Set(["application/pdf", ...allowedImageMimes]);

    const inputBlocks = [];
    let allowedPages = null;

    if (Array.isArray(pageImages) && pageImages.length > 0) {
      if (pageImages.length > 4) {
        return res.status(400).json({
          error: "Mỗi lượt phân tích AI tối đa 4 trang để đảm bảo độ chính xác."
        });
      }
      let totalBase64Chars = 0;
      const pageNumbers = [];
      for (const item of pageImages) {
        const pageNumber = Math.floor(Number(item?.pageNumber));
        const dataBase64 = typeof item?.dataBase64 === "string" ? item.dataBase64 : "";
        const imgMime = allowedImageMimes.has(item?.mimeType) ? item.mimeType : "image/jpeg";
        if (!Number.isFinite(pageNumber) || pageNumber < 1 || !dataBase64) {
          return res.status(400).json({ error: "Dữ liệu ảnh trang PDF không hợp lệ." });
        }
        totalBase64Chars += dataBase64.length;
        if (totalBase64Chars > 5_600_000) {
          return res.status(413).json({
            error: "Dung lượng cụm trang vượt giới hạn 3,8 MB. Thử giảm số trang mỗi lượt."
          });
        }
        pageNumbers.push(pageNumber);
        inputBlocks.push({
          type: "text",
          text: `--- TRANG ${pageNumber} ---`
        });
        inputBlocks.push({
          type: "image",
          data: dataBase64,
          mime_type: imgMime
        });
      }
      allowedPages = pageNumbers;
      let continuationHint = "";
      if (previousContext && typeof previousContext === "object") {
        const prevMode =
          previousContext.mode === "answer_key" ? "ĐÁP ÁN / LỜI GIẢI (answer_key)" : "ĐỀ CÂU HỎI (questions)";
        const prevType = previousContext.question_type || "multiple_choice";
        const prevNum = Number.isFinite(Number(previousContext.question_number))
          ? ` Câu ${previousContext.question_number}`
          : "";
        const incompleteNote = previousContext.incomplete_options
          ? ` (câu này ở cuối trang trước mới có đề bài/hình vẽ và hiện mới có ${Number(previousContext.existing_option_count) || 0}/4 phương án)`
          : "";
        continuationHint = `\nNgữ cảnh nối tiếp từ cuối trang trước: đang ở phần ${prevMode}, dạng ${prevType}${prevNum}${incompleteNote}. QUAN TRỌNG: Nếu đầu trang đầu tiên của lượt này là các phương án tiếp nối (VD: các ý a), b), c), d) của Phần II hoặc A, B, C, D của Phần I) hoặc lời giải tiếp nối mà không lặp lại tiêu đề "Câu ...", BẮT BUỘC vẫn xuất 1 phần tử trong mảng questions (hoặc answer_key nếu là lời giải) với ĐÚNG question_type = "${prevType}"${Number.isFinite(Number(previousContext.question_number)) ? ` và question_number = ${Math.floor(Number(previousContext.question_number))}` : ""}, điền đầy đủ các options đọc được (trường text có thể để chuỗi rỗng "" nếu đề bài đã nằm ở trang trước) để hệ thống ghép tự động với đề bài và hình vẽ ở trang trước.`;
      }
      inputBlocks.push({
        type: "text",
        text: `${EXTRACTION_PROMPT}\n\nLưu ý bổ sung cho lượt này: Các ảnh trên tương ứng với các trang [${pageNumbers.join(", ")}] của tệp "${fileName}". Nếu có câu hỏi hoặc lời giải bắt đầu ở cuối trang trước và tiếp nối sang trang kế tiếp trong cùng lượt này, hãy ghép thành 1 mục hoàn chỉnh.${continuationHint}`
      });
    } else {
      if (!fileBase64 || typeof fileBase64 !== "string") {
        return res.status(400).json({ error: "Thiếu dữ liệu tệp đề thi. Chọn lại tệp và thử lại." });
      }

      if (fileBase64.length > 5_600_000) {
        return res.status(413).json({
          error: "Tệp vượt giới hạn 3,8 MB của chế độ AI. Nén nhỏ tệp hoặc tách bớt trang rồi tải lên lại."
        });
      }

      const safeMime = allowedMimes.has(mimeType) ? mimeType : "application/pdf";
      const contentBlock =
        safeMime === "application/pdf"
          ? { type: "document", data: fileBase64, mime_type: "application/pdf" }
          : { type: "image", data: fileBase64, mime_type: safeMime };

      inputBlocks.push(contentBlock, {
        type: "text",
        text: EXTRACTION_PROMPT
      });
    }

    const client = new GoogleGenAI({ apiKey });

    const MODEL_CANDIDATES = [
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-4-neon"
    ];

    const isRetryableModelError = (err) => {
      if (err?.code === "AI_MODEL_TIMEOUT") return true;
      const status = Number(err?.status || err?.error?.httpMeta?.response?.status || 0);
      if (status === 429 || status === 503 || status === 500 || status === 504) return true;
      const msg = String(err?.message || "");
      return /high demand|rate limit|quota|resource_exhausted|unavailable|overloaded|timed?\s*out/i.test(
        msg
      );
    };

    const withTimeout = (promise, ms, modelName) => {
      let timerId = null;
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          const timeoutErr = new Error(`Model ${modelName} timed out after ${Math.round(ms / 1000)}s`);
          timeoutErr.code = "AI_MODEL_TIMEOUT";
          timeoutErr.status = 504;
          reject(timeoutErr);
        }, ms);
      });
      return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timerId) clearTimeout(timerId);
      });
    };

    const nowMs = Date.now();
    const activeCandidates = MODEL_CANDIDATES.filter((m) => {
      const until = EXHAUSTED_MODELS.get(m);
      return !until || until <= nowMs;
    });
    const candidatesToTry = activeCandidates.length > 0 ? activeCandidates : MODEL_CANDIDATES;

    const requestStartMs = Date.now();
    const TOTAL_BUDGET_MS = 53_000;
    let interaction = null;
    let usedModel = candidatesToTry[0];
    let lastModelErr = null;

    for (let idx = 0; idx < candidatesToTry.length; idx++) {
      const modelName = candidatesToTry[idx];
      const elapsedMs = Date.now() - requestStartMs;
      const remainingMs = TOTAL_BUDGET_MS - elapsedMs;
      if (remainingMs < 8_000) {
        if (!lastModelErr) {
          const budgetErr = new Error("Total AI processing budget exhausted");
          budgetErr.code = "AI_MODEL_TIMEOUT";
          budgetErr.status = 504;
          lastModelErr = budgetErr;
        }
        break;
      }
      // Dành tối đa 36s cho model chính khi còn model dự phòng nhanh hơn phía sau; model cuối dùng hết ngân sách còn lại
      const hasFallback = idx < candidatesToTry.length - 1;
      const attemptTimeoutMs = hasFallback ? Math.min(36_000, remainingMs) : remainingMs;

      try {
        interaction = await withTimeout(
          client.interactions.create(
            {
              model: modelName,
              store: false,
              input: inputBlocks,
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: EXAM_JSON_SCHEMA
              }
            },
            {
              retries: { strategy: "none" },
              timeout_ms: attemptTimeoutMs
            }
          ),
          attemptTimeoutMs,
          modelName
        );
        usedModel = modelName;
        lastModelErr = null;
        break;
      } catch (modelErr) {
        lastModelErr = modelErr;
        const status = Number(
          modelErr?.status || modelErr?.error?.httpMeta?.response?.status || 0
        );
        if (status === 429 || /rate limit|quota|resource_exhausted/i.test(String(modelErr?.message || ""))) {
          EXHAUSTED_MODELS.set(modelName, Date.now() + EXHAUSTED_MODEL_TTL_MS);
        }
        console.warn(
          `[parse-pdf-ai] Model ${modelName} failed (status=${status}):`,
          modelErr?.message || modelErr
        );
        if (!isRetryableModelError(modelErr)) {
          throw modelErr;
        }
      }
    }

    if (!interaction) {
      throw lastModelErr || new Error("All AI models failed");
    }

    const rawText = interaction.output_text || "";
    const parsed = JSON.parse(rawText);
    const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : [];

    const questions = rawQuestions
      .map((q) => {
        const qType = ["multiple_choice", "true_false", "short_answer"].includes(q.question_type)
          ? q.question_type
          : "multiple_choice";
        const detected = Boolean(q.answer_detected);
        const options =
          qType === "short_answer"
            ? []
            : (Array.isArray(q.options) ? q.options : []).map((o, idx) => ({
                code:
                  o.code ||
                  (qType === "true_false"
                    ? ["a", "b", "c", "d"][idx] || "a"
                    : ["A", "B", "C", "D"][idx] || "A"),
                text: repairJsonEscapedLatex(String(o.text || "")).trim(),
                is_correct: detected ? Boolean(o.is_correct) : false
              }));
        const shortAns = qType === "short_answer" ? sanitizeShort(q.short_answer) : null;
        const finalDetected =
          qType === "short_answer"
            ? Boolean(shortAns)
            : qType === "true_false"
              ? detected && options.length === 4
              : detected && options.some((o) => o.is_correct);

        const qNumRaw = Math.floor(Number(q.question_number));
        const figureBox = sanitizeFigureBox(q.figure_box, allowedPages);
        const imageNote = q.image_note ? String(q.image_note).trim() : null;
        const cleanTextRaw = repairJsonEscapedLatex(String(q.text || ""))
          .trim()
          .replace(/^(?:(?:Câu|Cau|Question|Bài|Bai)\s+\d+\s*(?:[:.)\-–—]+|\s+(?=[A-ZÀ-Ỹ])))\s*/i, "")
          .trim();
        const cleanText = stripVariationMarkdownTable(cleanTextRaw, {
          hasFigure: Boolean(figureBox),
          imageNote: imageNote || ""
        });
        return {
          question_type: qType,
          question_number: Number.isFinite(qNumRaw) && qNumRaw >= 1 ? qNumRaw : null,
          points: qType === "true_false" ? 1.0 : qType === "short_answer" ? 0.5 : 0.25,
          passage: q.passage ? repairJsonEscapedLatex(String(q.passage)).trim() : null,
          text: cleanText,
          options,
          short_answer: shortAns,
          explanation: q.explanation ? repairJsonEscapedLatex(String(q.explanation)).trim() : null,
          image_note: imageNote,
          imageNote,
          figure_box: figureBox,
          answerDetected: finalDetected,
          answerSource: finalDetected ? "ai" : "missing"
        };
      })
      .filter((q) => {
        const hasRealOptions =
          Array.isArray(q.options) &&
          q.options.some((o) => String(o?.text || "").trim().length > 0);
        // Cho phép giữ lại phần tử nối tiếp chỉ gồm options a/b/c/d hoặc A/B/C/D khi đề bài+hình ở cuối trang trước
        if (!q.text && !hasRealOptions) return false;
        // Chặn câu hỏi ma sinh từ tiêu đề phần / bảng đáp án ở trang cuối
        if (
          q.text &&
          q.text.length <= 160 &&
          /^(?:(?:\d+\.\s*)?phần\s+[ivx0-9]+|bảng\s+đáp\s+án|đáp\s+án(?:\s+và\s+lời\s+giải)?|hướng\s+dẫn\s+(?:chấm|giải)|mỗi\s+ý\s+đúng|trắc\s+nghiệm\s+(?:nhiều|đúng|trả\s+lời))/i.test(
            q.text
          )
        ) {
          return false;
        }
        return true;
      });

    const rawAnswerKey = Array.isArray(parsed?.answer_key) ? parsed.answer_key : [];
    const answerKey = rawAnswerKey
      .map((entry) => {
        const qType = ["multiple_choice", "true_false", "short_answer"].includes(
          entry?.question_type
        )
          ? entry.question_type
          : null;
        const qNum = Math.floor(Number(entry?.question_number));
        if (!qType || !Number.isFinite(qNum) || qNum < 1) return null;
        return {
          question_type: qType,
          question_number: qNum,
          mc_answer: entry?.mc_answer ? String(entry.mc_answer).trim() : null,
          tf_answers:
            entry?.tf_answers && typeof entry.tf_answers === "object" ? entry.tf_answers : null,
          short_answer: entry?.short_answer ? sanitizeShort(entry.short_answer) : null,
          explanation: entry?.explanation ? repairJsonEscapedLatex(String(entry.explanation)).trim() : null
        };
      })
      .filter(Boolean);

    const lastContext =
      parsed?.last_context && typeof parsed.last_context === "object"
        ? {
            mode: parsed.last_context.mode === "answer_key" ? "answer_key" : "questions",
            question_type: ["multiple_choice", "true_false", "short_answer"].includes(
              parsed.last_context.question_type
            )
              ? parsed.last_context.question_type
              : "multiple_choice",
            question_number: Number.isFinite(Number(parsed.last_context.question_number))
              ? Math.floor(Number(parsed.last_context.question_number))
              : null
          }
        : null;

    const stats = {
      total: questions.length,
      mc: questions.filter((q) => q.question_type === "multiple_choice").length,
      tf: questions.filter((q) => q.question_type === "true_false").length,
      sa: questions.filter((q) => q.question_type === "short_answer").length,
      detectedAnswers: questions.filter((q) => q.answerDetected).length,
      missingAnswers: questions.filter((q) => !q.answerDetected).length
    };

    return res.status(200).json({
      questions,
      answerKey,
      lastContext,
      stats,
      fileName,
      fileType: "pdf",
      pagesProcessed: allowedPages,
      poweredBy: usedModel
    });
  } catch (err) {
    console.error("[parse-pdf-ai] Error:", err);
    const status = Number(err?.status || err?.error?.httpMeta?.response?.status || 0);
    const msg = String(err?.message || "");
    if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
      return res.status(429).json({
        error:
          "API Gemini đã chạm giới hạn lượt đọc miễn phí trong ngày (Free Tier). Đợi đặt lại hạn mức hoặc nâng cấp gói Gemini API."
      });
    }
    if (status === 504 || err?.code === "AI_MODEL_TIMEOUT") {
      return res.status(504).json({
        code: "AI_TIMEOUT",
        error:
          "Cụm trang này quá nhiều công thức nên vượt giới hạn 60 giây của máy chủ. Thử đọc ít trang hơn mỗi lượt."
      });
    }
    if (status === 503 || /high demand|unavailable|overloaded/i.test(msg)) {
      return res.status(503).json({
        error:
          "Máy chủ AI Google đang quá tải tạm thời (503). Đợi khoảng 20–30 giây rồi bấm thử lại."
      });
    }
    return res.status(500).json({
      error: "Không thể đọc tệp đề thi bằng AI lúc này. Kiểm tra kết nối và thử lại."
    });
  }
}
