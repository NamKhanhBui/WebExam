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
import {
  AI_PARSER_RATE_LIMIT,
  hashScopedKey,
  evaluateRateLimitWindow,
  computeNextRateLimitRecord,
  createInMemoryRateLimitCache
} from "./_rateLimitLogic.js";
import { repairJsonEscapedLatex } from "./_latexRepair.js";
import { normalizeSolvedShortAnswer } from "./_aiSolverLogic.js";

const aiSolverRateLimitCache = createInMemoryRateLimitCache({
  ttlMs: AI_PARSER_RATE_LIMIT.memCacheTtlMs,
  maxEntries: 500
});

const EXHAUSTED_SOLVER_MODELS = new Map();
const EXHAUSTED_MODEL_TTL_MS = 10 * 60 * 1000;

async function enforceAiSolverRateLimit(authUser) {
  const nowMs = Date.now();
  const projectId = authUser.projectId || "default";
  const docId = hashScopedKey("ai_solve", projectId, [authUser.uid]);
  const cachedRecord = aiSolverRateLimitCache.get(docId, nowMs);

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
      console.error("[solve-questions-ai] rate-limit read failed:", err?.message || err);
    }
  }

  const evalResult = evaluateRateLimitWindow(currentRecord, nowMs, AI_PARSER_RATE_LIMIT);
  if (!evalResult.allowed) {
    aiSolverRateLimitCache.set(docId, currentRecord, nowMs);
    return evalResult;
  }

  const nextRecord = computeNextRateLimitRecord(currentRecord, {
    outcome: "other_attempt",
    nowMs,
    config: AI_PARSER_RATE_LIMIT
  });
  aiSolverRateLimitCache.set(docId, nextRecord, nowMs);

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
      console.error("[solve-questions-ai] rate-limit write failed:", err?.message || err);
    }
  }

  return evalResult;
}

const SOLVE_JSON_SCHEMA = {
  type: "object",
  properties: {
    solutions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          question_type: {
            type: "string",
            enum: ["multiple_choice", "true_false", "short_answer"]
          },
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
        required: ["index", "question_type"]
      }
    }
  },
  required: ["solutions"]
};

const SOLVER_SYSTEM_PROMPT = `Bạn là giáo viên giỏi bậc THPT Việt Nam (Chương trình GDPT 2018: Toán, Vật lí, Hóa học, Sinh học, Lịch sử, Địa lí, GDKT&PL, Tin học, Tiếng Anh, Công nghệ).
Hãy giải chính xác từng câu hỏi được cung cấp (kèm hình vẽ/đồ thị/bảng biến thiên nếu có) và trả về JSON theo đúng schema.

Quy tắc BẮT BUỘC:
1. Trả về đúng trường "index" của từng câu hỏi đã gửi lên.
2. Theo từng dạng câu hỏi GDPT 2018:
   - multiple_choice (Phần I): điền mc_answer là 1 chữ cái duy nhất "A", "B", "C" hoặc "D".
   - true_false (Phần II): điền tf_answers là object đủ 4 khóa boolean { "a": true/false, "b": true/false, "c": true/false, "d": true/false }.
   - short_answer (Phần III): điền short_answer CHỈ gồm phần số tối đa 4 ký tự, BỎ đơn vị đo, dùng dấu phẩy thập phân kiểu Việt Nam (VD: "-2,5", "0,48", "146", "35"). Làm tròn đúng yêu cầu đề bài.
3. Trường explanation: trình bày lời giải ngắn gọn, rõ ràng, dễ hiểu bằng tiếng Việt. Bọc mọi công thức Toán/Lí/Hóa trong $...$ chuẩn KaTeX (escape đúng 2 dấu gạch chéo ngược trong JSON như \\\\frac, \\\\begin, \\\\text, \\\\tan, \\\\neq). Với Phần II giải thích ngắn từng ý a), b), c), d).
4. Kiểm tra lại phép tính trước khi chốt đáp án.`;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức gửi yêu cầu không được hỗ trợ." });
  }

  let authUser;
  try {
    authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["teacher", "admin"],
      "Tài khoản hiện tại không có quyền dùng trình giải đề AI. Đăng nhập bằng tài khoản Giáo viên hoặc Quản trị viên."
    );
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(401).json({
      error: "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục."
    });
  }

  const rateCheck = await enforceAiSolverRateLimit(authUser);
  if (!rateCheck.allowed) {
    if (typeof res.setHeader === "function") {
      res.setHeader("Retry-After", String(rateCheck.retryAfterSeconds));
    }
    return res.status(429).json({
      code: "AI_RATE_LIMITED",
      retry_after: rateCheck.retryAfterSeconds,
      error: "Bạn đã gửi quá nhiều lượt giải đề AI trong 15 phút. Đợi ít phút rồi thử lại."
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "Trình giải đề AI chưa được kích hoạt trên máy chủ. Liên hệ Quản trị viên để cấu hình."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const subject = String(body.subject || "").trim().slice(0, 80);
    const gradeLevel = String(body.gradeLevel || "").trim().slice(0, 20);
    const rawItems = Array.isArray(body.questions) ? body.questions : [];

    if (rawItems.length === 0) {
      return res.status(400).json({ error: "Không có câu hỏi nào cần giải." });
    }
    if (rawItems.length > 8) {
      return res.status(400).json({
        error: "Mỗi lượt giải AI tối đa 8 câu hỏi để đảm bảo độ chính xác."
      });
    }

    const allowedImageMimes = new Set(["image/png", "image/jpeg", "image/webp"]);
    let totalImageChars = 0;
    const inputBlocks = [
      {
        type: "text",
        text: `${SOLVER_SYSTEM_PROMPT}\n\nNgữ cảnh bộ môn: ${subject || "THPT"} · Khối: ${gradeLevel || "12"}.`
      }
    ];

    for (const q of rawItems) {
      const idx = Math.floor(Number(q?.index));
      if (!Number.isFinite(idx) || idx < 0) continue;
      const qType = ["multiple_choice", "true_false", "short_answer"].includes(q?.question_type)
        ? q.question_type
        : "multiple_choice";

      const lines = [`=== CÂU HỎI [index=${idx}] (loại: ${qType}) ===`];
      if (q?.passage) {
        lines.push(`Đoạn văn / Ngữ liệu:\n${String(q.passage).slice(0, 6000)}`);
      }
      lines.push(`Đề bài: ${String(q?.text || "").slice(0, 6000)}`);
      if (qType !== "short_answer" && Array.isArray(q?.options) && q.options.length > 0) {
        lines.push("Các phương án / ý:");
        for (const o of q.options.slice(0, 6)) {
          lines.push(`- ${String(o?.code || "").trim()}. ${String(o?.text || "").slice(0, 1200)}`);
        }
      }
      if (q?.image_note) {
        lines.push(`Mô tả hình minh họa: ${String(q.image_note).slice(0, 400)}`);
      }

      inputBlocks.push({ type: "text", text: lines.join("\n") });

      if (typeof q?.imageBase64 === "string" && q.imageBase64.length > 0) {
        totalImageChars += q.imageBase64.length;
        if (totalImageChars <= 4_800_000) {
          const imgMime = allowedImageMimes.has(q?.imageMimeType)
            ? q.imageMimeType
            : "image/jpeg";
          inputBlocks.push({
            type: "image",
            data: q.imageBase64,
            mime_type: imgMime
          });
        }
      }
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
      const until = EXHAUSTED_SOLVER_MODELS.get(m);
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
      const remainingMs = TOTAL_BUDGET_MS - (Date.now() - requestStartMs);
      if (remainingMs < 8_000) {
        if (!lastModelErr) {
          const budgetErr = new Error("Total AI solving budget exhausted");
          budgetErr.code = "AI_MODEL_TIMEOUT";
          budgetErr.status = 504;
          lastModelErr = budgetErr;
        }
        break;
      }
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
                schema: SOLVE_JSON_SCHEMA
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
          EXHAUSTED_SOLVER_MODELS.set(modelName, Date.now() + EXHAUSTED_MODEL_TTL_MS);
        }
        if (!isRetryableModelError(modelErr)) {
          throw modelErr;
        }
      }
    }

    if (!interaction) {
      throw lastModelErr || new Error("All AI models failed");
    }

    const parsed = JSON.parse(interaction.output_text || "{}");
    const rawSolutions = Array.isArray(parsed?.solutions) ? parsed.solutions : [];
    const solutions = rawSolutions
      .map((entry) => {
        const idx = Math.floor(Number(entry?.index));
        if (!Number.isFinite(idx) || idx < 0) return null;
        const qType = ["multiple_choice", "true_false", "short_answer"].includes(
          entry?.question_type
        )
          ? entry.question_type
          : "multiple_choice";
        return {
          index: idx,
          question_type: qType,
          mc_answer: entry?.mc_answer ? String(entry.mc_answer).trim() : null,
          tf_answers:
            entry?.tf_answers && typeof entry.tf_answers === "object" ? entry.tf_answers : null,
          short_answer: entry?.short_answer
            ? normalizeSolvedShortAnswer(entry.short_answer)
            : null,
          explanation: entry?.explanation
            ? repairJsonEscapedLatex(String(entry.explanation)).trim()
            : null
        };
      })
      .filter(Boolean);

    return res.status(200).json({
      solutions,
      poweredBy: usedModel
    });
  } catch (err) {
    console.error("[solve-questions-ai] Error:", err);
    const status = Number(err?.status || err?.error?.httpMeta?.response?.status || 0);
    const msg = String(err?.message || "");
    if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
      return res.status(429).json({
        error: "API Gemini đã chạm giới hạn lượt dùng miễn phí. Đợi ít phút rồi thử lại."
      });
    }
    if (status === 504 || err?.code === "AI_MODEL_TIMEOUT") {
      return res.status(504).json({
        code: "AI_TIMEOUT",
        error: "Lượt giải này vượt giới hạn 60 giây của máy chủ."
      });
    }
    if (status === 503 || /high demand|unavailable|overloaded/i.test(msg)) {
      return res.status(503).json({
        error: "Máy chủ AI đang quá tải tạm thời. Đợi khoảng 20–30 giây rồi thử lại."
      });
    }
    return res.status(500).json({
      error: "Không thể giải đáp án bằng AI lúc này. Kiểm tra kết nối và thử lại."
    });
  }
}
