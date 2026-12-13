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
Hãy đọc kỹ TẤT CẢ các trang của tài liệu đính kèm (kể cả trang ảnh scan, công thức MathType, bảng đáp án cuối đề và lời giải chi tiết) và trích xuất toàn bộ câu hỏi thành JSON chuẩn theo schema.

Quy tắc BẮT BUỘC:
1. Phân loại đúng 3 phần:
   - Phần I (4 lựa chọn A, B, C, D): question_type = "multiple_choice", options gồm 4 phần tử code "A", "B", "C", "D".
   - Phần II (Đúng/Sai 4 ý a, b, c, d): question_type = "true_false", options gồm 4 phần tử code "a", "b", "c", "d", is_correct = true nếu ý đó Đúng, false nếu Sai.
   - Phần III (Trả lời ngắn): question_type = "short_answer", options = [], short_answer là đáp số tối đa 4 ký tự (VD: "7,35", "-2,5", "1990", dùng dấu phẩy thập phân kiểu Việt Nam nếu có).
2. Định dạng công thức Toán/Lí/Hóa chuẩn KaTeX (đặc biệt các ký hiệu MathType THPT Việt Nam):
   - Bọc MỌI công thức, ký hiệu, phân số, lũy thừa, chỉ số, vectơ, tích phân, công thức hóa học trong dấu $...$ (VD: $\\log_3(x-1)=1$, $\\overrightarrow{AB}$, $\\frac{x^2+1}{x-1}$, $\\text{Fe}_2\\text{O}_3$, $10^{-6}$).
   - Hệ phương trình / hàm nhiều công thức ngoặc nhọn: dùng $\\begin{cases} x+y=2 \\\\ x-y=0 \\end{cases}$.
   - Phương trình "hoặc" ngoặc vuông đầu dòng: dùng $\\left[ \\begin{aligned} x=1 \\\\ x=2 \\end{aligned} \\right.$.
   - Hình học & Giải tích: vectơ $\\overrightarrow{AB}$, góc $\\widehat{ABC}$, cung lượng giác $\\overset{\\frown}{AB}$, giới hạn một bên $\\lim_{x \\to 1^+}$, tích phân xác định $\\int_{a}^{b} f(x)\\,dx$.
   - Vật lí & Hóa học: đồng vị hạt nhân $^{235}_{92}\\text{U}$, phương trình phản ứng có điều kiện $\\xrightarrow{t^\\circ,\\,\\text{xt}}$.
   - Không bỏ sót công thức nào ở cả đề bài lẫn phương án A, B, C, D, a), b), c), d).
3. Nhận diện mọi kiểu đáp án:
   - Tự động đối chiếu dấu *, highlight/tô màu, gạch chân, khoanh tròn, chữ màu đỏ/xanh, dòng "Đáp án:", BẢNG ĐÁP ÁN riêng ở cuối tài liệu và phần HƯỚNG DẪN GIẢI / LỜI GIẢI CHI TIẾT.
   - Nếu tìm thấy đáp án, đặt answer_detected = true và điền đúng is_correct hoặc short_answer. Nếu tài liệu hoàn toàn không có đáp án cho câu đó, đặt answer_detected = false.
   - Nếu có lời giải chi tiết trong tài liệu, tóm gọn ngắn gọn vào trường explanation (giữ công thức LaTeX $...$).
4. Hình vẽ minh họa (đồ thị, bảng biến thiên, hình học không gian, mạch điện, sơ đồ thực nghiệm Hóa/Sinh...):
   - Khi câu hỏi có hình vẽ, đồ thị, bảng biến thiên, mạch điện hoặc sơ đồ minh họa, BẮT BUỘC trả tọa độ khung bao figure_box theo hệ quy chiếu chuẩn 0..1000: { page, ymin, xmin, ymax, xmax } (page bắt đầu từ 1; ymin/ymax là tọa độ dọc từ trên xuống 0..1000; xmin/xmax là tọa độ ngang từ trái sang 0..1000).
   - Khung figure_box phải bao trọn cả nhãn trục tọa độ ($Ox, Oy$), tên đỉnh ($S, A, B, C, D...$), ký hiệu thông số và chú thích nằm trong hình, nhưng KHÔNG cắt lẫn dòng văn bản của câu hỏi hay các phương án A, B, C, D bên ngoài hình.
   - Đồng thời ghi mô tả ngắn vào image_note (VD: "Đồ thị hàm số bậc ba trên mặt phẳng Oxy"). Không vẽ ASCII art vào text.
   - Nếu câu hỏi không có hình vẽ minh họa, đặt figure_box = null và image_note = null.
5. Đoạn văn đọc hiểu / bài điền từ (Reading Passage, Advertisement, Leaflet... trong môn Tiếng Anh / Ngữ văn):
   - Nếu nhiều câu hỏi dùng chung 1 đoạn văn (VD: "Read the following passage... from 1 to 10"), BẮT BUỘC chép đầy đủ toàn bộ đoạn văn đó vào trường passage của TỪNG câu hỏi thuộc phạm vi đó để khi học sinh làm bài luôn nhìn thấy đoạn văn.`;

function sanitizeShort(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim().replace(/\s+/g, "").slice(0, 4);
}

function sanitizeFigureBox(box) {
  if (!box || typeof box !== "object") return null;
  const page = Math.floor(Number(box.page));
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
    const { fileBase64, mimeType = "application/pdf", fileName = "de-thi.pdf" } = body;

    if (!fileBase64 || typeof fileBase64 !== "string") {
      return res.status(400).json({ error: "Thiếu dữ liệu tệp đề thi. Chọn lại tệp và thử lại." });
    }

    if (fileBase64.length > 5_600_000) {
      return res.status(413).json({
        error: "Tệp vượt giới hạn 3,8 MB của chế độ AI. Nén nhỏ tệp hoặc tách bớt trang rồi tải lên lại."
      });
    }

    const allowedMimes = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp"
    ]);
    const safeMime = allowedMimes.has(mimeType) ? mimeType : "application/pdf";

    const client = new GoogleGenAI({ apiKey });
    const contentBlock =
      safeMime === "application/pdf"
        ? { type: "document", data: fileBase64, mime_type: "application/pdf" }
        : { type: "image", data: fileBase64, mime_type: safeMime };

    const interaction = await client.interactions.create({
      model: "gemini-4-hydrogen",
      store: false,
      input: [
        contentBlock,
        {
          type: "text",
          text: EXTRACTION_PROMPT
        }
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: EXAM_JSON_SCHEMA
      }
    });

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
          figure_box: sanitizeFigureBox(q.figure_box),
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
      poweredBy: "gemini-4-hydrogen"
    });
  } catch (err) {
    console.error("[parse-pdf-ai] Error:", err);
    return res.status(500).json({
      error: "Không thể đọc tệp đề thi bằng AI lúc này. Kiểm tra kết nối và thử lại."
    });
  }
}
