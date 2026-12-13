import { GoogleGenAI } from "@google/genai";
import { ApiAuthError, verifyAuthUser, requireRole } from "./_firebaseAdmin.js";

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
    }
  },
  required: ["questions"]
};

const EXTRACTION_PROMPT = `Bạn là chuyên gia số hóa đề thi THPT Việt Nam theo Chương trình GDPT 2018 (Toán, Vật lí, Hóa học, Sinh học, Tiếng Anh...).
Hãy đọc kỹ TẤT CẢ các trang của tài liệu đính kèm (kể cả trang ảnh chụp/render từ PDF, công thức MathType, bảng biểu, hình vẽ, bảng đáp án cuối đề và lời giải chi tiết) và trích xuất toàn bộ câu hỏi thành JSON chuẩn theo schema.

Quy tắc BẮT BUỘC:
1. Phân loại đúng 3 phần:
   - Phần I (4 lựa chọn A, B, C, D): question_type = "multiple_choice", options gồm 4 phần tử code "A", "B", "C", "D".
   - Phần II (Đúng/Sai 4 ý a, b, c, d): question_type = "true_false", options gồm 4 phần tử code "a", "b", "c", "d", is_correct = true nếu ý đó Đúng, false nếu Sai.
   - Phần III (Trả lời ngắn): question_type = "short_answer", options = [], short_answer là đáp số tối đa 4 ký tự (VD: "7,35", "-2,5", "1990", dùng dấu phẩy thập phân kiểu Việt Nam nếu có).
   - Bỏ qua phần tiêu đề đề cương, mục lục "NỘI DUNG ÔN TẬP", số trang ở chân trang; chỉ trích xuất các câu hỏi thực sự.
2. Định dạng công thức Toán/Lí/Hóa chuẩn KaTeX (đặc biệt các ký hiệu MathType THPT Việt Nam):
   - Bọc MỌI công thức, ký hiệu, phân số, lũy thừa, chỉ số, căn thức, vectơ, tập hợp số, tích phân, công thức hóa học trong dấu $...$ (VD: $\\mathbb{R}$, $\\mathbb{N}$, $\\log_3(x-1)=1$, $\\overrightarrow{AB}$, $\\vec{a} = (4;-1;1)$, $\\frac{-x-3}{x-1}$, $\\sqrt[3]{x^3+3x^2-2}$, $\\text{Fe}_2\\text{O}_3$, $10^{-6}$).
   - Hệ phương trình / hàm nhiều công thức ngoặc nhọn: dùng $\\begin{cases} x+y=2 \\\\ x-y=0 \\end{cases}$.
   - Phương trình "hoặc" ngoặc vuông đầu dòng: dùng $\\left[ \\begin{aligned} x=1 \\\\ x=2 \\end{aligned} \\right.$.
   - Hình học & Giải tích: vectơ $\\overrightarrow{AB}$, độ dài $|\\overrightarrow{MA}+\\overrightarrow{MB}+\\overrightarrow{MC}|$, góc $\\widehat{ABC}$ hoặc $(\\overrightarrow{AD}, \\overrightarrow{GE})$, cung lượng giác $\\overset{\\frown}{AB}$, giới hạn một bên $\\lim_{x \\to 1^+}$, tích phân xác định $\\int_{a}^{b} f(x)\\,dx$.
   - Vật lí & Hóa học: đồng vị hạt nhân $^{235}_{92}\\text{U}$, phương trình phản ứng có điều kiện $\\xrightarrow{t^\\circ,\\,\\text{xt}}$.
   - Không bỏ sót công thức nào ở cả đề bài lẫn phương án A, B, C, D, a), b), c), d).
3. Bảng số liệu & bảng tần số ghép nhóm (KHÔNG phải bảng biến thiên):
   - Khi câu hỏi chứa bảng số liệu thống kê, bảng tần số ghép nhóm, bảng giá trị (nhiều dòng/cột chữ và số), BẮT BUỘC trích xuất thành bảng Markdown chuẩn ngay trong trường text (có dòng tiêu đề, dòng phân cách |---|---| và các dòng dữ liệu), giữ nguyên công thức KaTeX trong từng ô (VD: $| [40;50) | [50;60) | [60;70) |$).
   - Nếu trong ô bảng có dấu giá trị tuyệt đối, viết $\\lvert x \\rvert$ thay vì ký tự | để không phá cấu trúc cột bảng.
   - Với bảng số liệu thuần chữ/số đã trích thành Markdown table đầy đủ, KHÔNG cần cắt ảnh (đặt figure_box = null trừ khi câu hỏi còn kèm thêm hình vẽ/biểu đồ riêng).
4. Hình vẽ minh họa, đồ thị, biểu đồ cột & BẢNG BIẾN THIÊN:
   - Khi câu hỏi có hình vẽ, đồ thị hàm số, BẢNG BIẾN THIÊN (có mũi tên lên/xuống), bảng xét dấu đạo hàm, biểu đồ cột, hình học không gian, hình phẳng, mạch điện hoặc sơ đồ: BẮT BUỘC trả tọa độ khung bao figure_box theo hệ quy chiếu chuẩn 0..1000: { page, ymin, xmin, ymax, xmax }.
   - Giá trị "page" BẮT BUỘC là số trang thực tế được ghi ở nhãn "--- TRANG N ---" ngay phía trên ảnh trang chứa hình vẽ đó (hoặc số trang 1-based của PDF).
   - Khung figure_box phải bao trọn toàn bộ hình vẽ/bảng biến thiên/biểu đồ gồm cả viền bảng, nhãn trục tọa độ ($Ox, Oy$), tiêu đề biểu đồ, tên đỉnh ($S, A, B, C, D...$), ký hiệu thông số, nhưng BẮT BUỘC đặt ymin và ymax nằm gọn trong khoảng trắng sát mép hình/viền bảng — TUYỆT ĐỐI KHÔNG chườm lên dòng đề bài phía trên (VD: "Cho hàm số... có bảng biến thiên như sau:") hay dòng câu hỏi / phương án phía dưới (VD: "Giá trị cực đại của hàm số là:").
   - ĐẶC BIỆT: Nếu câu hỏi có 4 hình vẽ/đồ thị nằm ở 4 phương án A, B, C, D (VD: "Hình vẽ nào dưới đây là đồ thị của hàm số..."), hãy đặt figure_box bao trọn CẢ 4 HÌNH kèm nhãn A., B., C., D. của chúng, và điền text cho 4 options lần lượt là "Hình A", "Hình B", "Hình C", "Hình D".
   - Đồng thời ghi mô tả ngắn vào image_note (VD: "Bảng biến thiên hàm số y = f(x)", "Đồ thị hàm số bậc ba trên mặt phẳng Oxy"). Không vẽ ASCII art vào text.
   - Nếu câu hỏi không có hình vẽ/bảng biến thiên/biểu đồ, đặt figure_box = null và image_note = null.
5. Nhận diện mọi kiểu đáp án:
   - Tự động đối chiếu dấu *, highlight/tô màu, gạch chân, khoanh tròn, chữ màu đỏ/xanh, dòng "Đáp án:", BẢNG ĐÁP ÁN riêng ở cuối tài liệu và phần HƯỚNG DẪN GIẢI / LỜI GIẢI CHI TIẾT.
   - Nếu tìm thấy đáp án, đặt answer_detected = true và điền đúng is_correct hoặc short_answer. Nếu tài liệu hoàn toàn không có đáp án cho câu đó, đặt answer_detected = false.
   - Nếu có lời giải chi tiết trong tài liệu, tóm gọn ngắn gọn vào trường explanation (giữ công thức LaTeX $...$).
6. Đoạn văn đọc hiểu / bài điền từ (Reading Passage, Advertisement, Leaflet... trong môn Tiếng Anh / Ngữ văn):
   - Nếu nhiều câu hỏi dùng chung 1 đoạn văn (VD: "Read the following passage... from 1 to 10"), BẮT BUỘC chép đầy đủ toàn bộ đoạn văn đó vào trường passage của TỪNG câu hỏi thuộc phạm vi đó để khi học sinh làm bài luôn nhìn thấy đoạn văn.`;

function sanitizeShort(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim().replace(/\s+/g, "").slice(0, 4);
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

  try {
    const authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["teacher", "admin"],
      "Tài khoản hiện tại không có quyền dùng trình đọc đề AI. Đăng nhập bằng tài khoản Giáo viên hoặc Quản trị viên."
    );
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(401).json({
      error: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục."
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
      fileName = "de-thi.pdf",
      pageImages = null
    } = body;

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
      inputBlocks.push({
        type: "text",
        text: `${EXTRACTION_PROMPT}\n\nLưu ý bổ sung cho lượt này: Các ảnh trên tương ứng với các trang [${pageNumbers.join(", ")}] của tệp "${fileName}". Nếu có câu hỏi bắt đầu ở cuối trang trước và tiếp nối sang trang kế tiếp trong cùng lượt này, hãy ghép thành 1 câu hoàn chỉnh.`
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
      const status = Number(err?.status || err?.error?.httpMeta?.response?.status || 0);
      if (status === 429 || status === 503 || status === 500 || status === 504) return true;
      const msg = String(err?.message || "");
      return /high demand|rate limit|quota|resource_exhausted|unavailable|overloaded/i.test(msg);
    };

    let interaction = null;
    let usedModel = MODEL_CANDIDATES[0];
    let lastModelErr = null;

    for (const modelName of MODEL_CANDIDATES) {
      try {
        interaction = await client.interactions.create({
          model: modelName,
          store: false,
          input: inputBlocks,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: EXAM_JSON_SCHEMA
          }
        });
        usedModel = modelName;
        lastModelErr = null;
        break;
      } catch (modelErr) {
        lastModelErr = modelErr;
        const status = Number(
          modelErr?.status || modelErr?.error?.httpMeta?.response?.status || 0
        );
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
                text: String(o.text || "").trim(),
                is_correct: detected ? Boolean(o.is_correct) : false
              }));
        const shortAns = qType === "short_answer" ? sanitizeShort(q.short_answer) : null;
        const finalDetected =
          qType === "short_answer"
            ? Boolean(shortAns)
            : qType === "true_false"
              ? detected && options.length === 4
              : detected && options.some((o) => o.is_correct);

        return {
          question_type: qType,
          points: qType === "true_false" ? 1.0 : qType === "short_answer" ? 0.5 : 0.25,
          passage: q.passage ? String(q.passage).trim() : null,
          text: String(q.text || "").trim(),
          options,
          short_answer: shortAns,
          explanation: q.explanation ? String(q.explanation).trim() : null,
          image_note: q.image_note ? String(q.image_note).trim() : null,
          imageNote: q.image_note ? String(q.image_note).trim() : null,
          figure_box: sanitizeFigureBox(q.figure_box, allowedPages),
          answerDetected: finalDetected,
          answerSource: finalDetected ? "ai" : "missing"
        };
      })
      .filter((q) => q.text.length > 0);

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
