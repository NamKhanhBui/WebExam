import express from "express";
import { Pool } from "pg";
import cors from "cors";
import axios from "axios";

const app = express();
const router = express.Router();
app.use(express.json({ limit: "5mb" }));
app.use(cors());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ALLOWED_TYPES = new Set(["multiple_choice", "true_false", "short_answer"]);
const SHORT_ANS_REGEX = /^-?[0-9]+([.,][0-9]+)?$/;

function defaultPointsForType(qType: string): number {
    if (qType === "true_false") return 1.0;
    if (qType === "short_answer") return 0.5;
    return 0.25;
}

function normalizeShortAnswerInput(val: any): string {
    return String(val ?? "").trim().replace(/\s+/g, "");
}

const DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

function sanitizeImageUrl(raw: any): { ok: boolean; value: string | null; error?: string } {
    if (raw === undefined || raw === null) return { ok: true, value: null };
    const val = String(raw).trim();
    if (!val) return { ok: true, value: null };

    if (val.startsWith("data:image/")) {
        if (val.length > 3_000_000) {
            return { ok: false, value: null, error: "Ảnh tải lên vượt quá dung lượng tối đa 2MB" };
        }
        if (!DATA_IMAGE_REGEX.test(val)) {
            return { ok: false, value: null, error: "Định dạng ảnh không hợp lệ (chỉ hỗ trợ PNG, JPG, WEBP, GIF, SVG)" };
        }
        if (val.startsWith("data:image/svg+xml;base64,")) {
            const decoded = Buffer.from(val.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8");
            if (/<script|on\w+\s*=|javascript:/i.test(decoded)) {
                return { ok: false, value: null, error: "Tệp SVG chứa mã không an toàn" };
            }
        }
        return { ok: true, value: val };
    }

    if (val.length <= 2048 && (val.startsWith("/diagrams/") || /^https?:\/\//i.test(val))) {
        return { ok: true, value: val };
    }

    return { ok: false, value: null, error: "Đường dẫn hình ảnh không hợp lệ" };
}

function sanitizeSvgCode(raw: any): { ok: boolean; value: string | null; error?: string } {
    if (raw === undefined || raw === null) return { ok: true, value: null };
    const val = String(raw).trim();
    if (!val) return { ok: true, value: null };
    if (val.length > 100_000) {
        return { ok: false, value: null, error: "Mã SVG vượt quá giới hạn 100KB" };
    }
    if (!/^<svg[\s>][\s\S]*<\/svg>$/i.test(val)) {
        return { ok: false, value: null, error: "svgCode phải là thẻ <svg>...</svg> hợp lệ" };
    }
    if (/<script|<iframe|<foreignObject|on\w+\s*=|javascript:/i.test(val)) {
        return { ok: false, value: null, error: "Mã SVG chứa nội dung không an toàn" };
    }
    return { ok: true, value: val };
}

function sanitizeImageNote(raw: any): string | null {
    if (raw === undefined || raw === null) return null;
    const val = String(raw).trim();
    if (!val) return null;
    return val.slice(0, 1000);
}

function validateQuestionPayload(q: any): {
    ok: boolean;
    error?: string;
    question_type: string;
    short_answer: string | null;
    explanation: string | null;
    svg_code: string | null;
    image_url: string | null;
    image_note: string | null;
    options: Array<{ code: string; text: string; is_correct: boolean }>;
    points: number;
} {
    const qType = ALLOWED_TYPES.has(q?.question_type) ? q.question_type : "multiple_choice";
    const text = String(q?.text ?? q?.content ?? "").trim();
    const explanation = q?.explanation ? String(q.explanation).trim() || null : null;
    const svgCheck = sanitizeSvgCode(q?.svgCode ?? q?.svg_code);
    if (!svgCheck.ok) {
        return { ok: false, error: svgCheck.error, question_type: qType, short_answer: null, explanation, svg_code: null, image_url: null, image_note: null, options: [], points: 0 };
    }
    const imgCheck = sanitizeImageUrl(q?.imageUrl ?? q?.image_url);
    if (!imgCheck.ok) {
        return { ok: false, error: imgCheck.error, question_type: qType, short_answer: null, explanation, svg_code: svgCheck.value, image_url: null, image_note: null, options: [], points: 0 };
    }
    const svg_code = svgCheck.value;
    const image_url = imgCheck.value;
    const image_note = sanitizeImageNote(q?.imageNote ?? q?.image_note);
    if (!text) {
        return { ok: false, error: "Nội dung câu hỏi không được để trống", question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: [], points: 0 };
    }

    const pts = Number(q?.points) > 0 ? Number(q.points) : defaultPointsForType(qType);

    if (qType === "short_answer") {
        const cleanAns = normalizeShortAnswerInput(q?.short_answer);
        if (!cleanAns || cleanAns.length > 4 || !SHORT_ANS_REGEX.test(cleanAns)) {
            return {
                ok: false,
                error: "Đáp án trả lời ngắn phải là số (chấp nhận dấu âm và dấu phẩy/chấm), tối đa 4 ký tự (VD: -2,5 hoặc 2026)",
                question_type: qType,
                short_answer: null,
                explanation,
                svg_code,
                image_url,
                image_note,
                options: [],
                points: pts
            };
        }
        return { ok: true, question_type: qType, short_answer: cleanAns, explanation, svg_code, image_url, image_note, options: [], points: pts };
    }

    if (qType === "true_false") {
        const rawOpts = Array.isArray(q?.options) ? q.options : [];
        if (rawOpts.length !== 4) {
            return { ok: false, error: "Câu hỏi Đúng/Sai chuẩn GDPT 2018 phải có đúng 4 mệnh đề a, b, c, d", question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: [], points: pts };
        }
        const codes = ["a", "b", "c", "d"];
        const normalized = rawOpts.map((o: any, idx: number) => ({
            code: codes[idx],
            text: String(o?.text ?? "").trim(),
            is_correct: Boolean(o?.is_correct)
        }));
        if (normalized.some((o) => !o.text)) {
            return { ok: false, error: "Nội dung các ý a, b, c, d không được để trống", question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: [], points: pts };
        }
        return { ok: true, question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: normalized, points: pts };
    }

    // Default: multiple_choice (Phần I - 4 phương án A, B, C, D)
    const rawOpts = Array.isArray(q?.options) ? q.options : [];
    if (rawOpts.length < 2) {
        return { ok: false, error: "Câu trắc nghiệm nhiều lựa chọn cần tối thiểu 2 phương án", question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: [], points: pts };
    }
    const normalized = rawOpts.map((o: any, idx: number) => ({
        code: String(o?.code || String.fromCharCode(65 + idx)).toUpperCase(),
        text: String(o?.text ?? "").trim(),
        is_correct: Boolean(o?.is_correct)
    }));
    if (normalized.some((o) => !o.text)) {
        return { ok: false, error: "Nội dung các phương án trả lời không được để trống", question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: [], points: pts };
    }
    if (!normalized.some((o) => o.is_correct)) {
        normalized[0].is_correct = true;
    }
    return { ok: true, question_type: qType, short_answer: null, explanation, svg_code, image_url, image_note, options: normalized, points: pts };
}

// Khởi tạo và nâng cấp bảng tương thích ngược 100% với dữ liệu cũ
const initDB = async () => {
    try {
        await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS question_banks (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                subject TEXT NOT NULL,
                grade_level TEXT DEFAULT '12',
                question_type TEXT DEFAULT 'multiple_choice',
                short_answer TEXT NULL,
                text TEXT NOT NULL,
                points NUMERIC(5,2) DEFAULT 0.25,
                created_at TIMESTAMP DEFAULT now()
            );
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS question_bank_options (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                question_bank_id UUID NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
                code TEXT NOT NULL,
                text TEXT NOT NULL,
                is_correct BOOLEAN DEFAULT false,
                created_at TIMESTAMP DEFAULT now()
            );
        `);

        // Non-destructive migrations for existing volumes
        await pool.query(`ALTER TABLE exams ADD COLUMN IF NOT EXISTS grade_level TEXT DEFAULT '12';`);
        await pool.query(`ALTER TABLE exams ADD COLUMN IF NOT EXISTS anti_cheat_enabled BOOLEAN DEFAULT false;`);
        await pool.query(`ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_violations INT DEFAULT 3;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS question_type TEXT DEFAULT 'multiple_choice';`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS short_answer TEXT NULL;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS explanation TEXT NULL;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS svg_code TEXT NULL;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_url TEXT NULL;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_note TEXT NULL;`);
        await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS order_index INT DEFAULT 0;`);
        await pool.query(`ALTER TABLE questions ALTER COLUMN points TYPE NUMERIC(5,2) USING points::numeric(5,2);`);

        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS grade_level TEXT DEFAULT '12';`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS question_type TEXT DEFAULT 'multiple_choice';`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS short_answer TEXT NULL;`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS explanation TEXT NULL;`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS svg_code TEXT NULL;`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS image_url TEXT NULL;`);
        await pool.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS image_note TEXT NULL;`);
        await pool.query(`ALTER TABLE question_banks ALTER COLUMN points TYPE NUMERIC(5,2) USING points::numeric(5,2);`);

        console.log("Exam DB schema verified for GDPT 2018 (3 question types + grade levels)");
    } catch (error: any) {
        console.error("DB migration warning:", error.message);
    }
};

initDB();

const SUBMISSION_SERVICE_URL = process.env.SUBMISSION_SERVICE_URL || "http://submission-service:3004";
const http = axios.create({ timeout: 5000 });

app.use((req, _res, next) => {
    console.log(`>>> [EXAM-SERVICE] ${req.method} | ${req.url}`);
    next();
});

const checkRole = (allowedRoles: string[]) => {
    return (req: any, res: any, next: any) => {
        const rolesHeader = req.headers["x-user-roles"] || "";
        const userRoles = typeof rolesHeader === "string" ? rolesHeader.split(",") : [];
        const hasPermission = allowedRoles.some((role) => userRoles.includes(role));

        if (!hasPermission) {
            return res.status(403).json({ error: "Bạn không có quyền thực hiện hành động này" });
        }
        next();
    };
};

const triggerRegrade = (examId: string) => {
    http.post(`${SUBMISSION_SERVICE_URL}/regrade/${examId}`)
        .then(() => console.log(`[AUTO-REGRADE] Triggered for exam: ${examId}`))
        .catch((err) => console.error("[AUTO-REGRADE] Error:", err.message));
};

// 1. Lấy danh sách đề kèm thống kê cấu trúc câu hỏi (Phần I, II, III)
router.get("/", async (_req, res) => {
    try {
        const r = await pool.query(`
            SELECT e.*,
                   COUNT(q.id)::int AS total_questions,
                   COUNT(q.id) FILTER (WHERE COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice')::int AS mc_count,
                   COUNT(q.id) FILTER (WHERE q.question_type = 'true_false')::int AS tf_count,
                   COUNT(q.id) FILTER (WHERE q.question_type = 'short_answer')::int AS sa_count
            FROM exams e
            LEFT JOIN exam_questions eq ON e.id = eq.exam_id
            LEFT JOIN questions q ON eq.question_id = q.id
            WHERE e.is_published = true
            GROUP BY e.id
            ORDER BY e.created_at DESC
        `);
        res.json(r.rows);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// 2. Tạo đề mới
router.post("/", checkRole(["teacher", "admin"]), async (req, res) => {
    try {
        const { title, subject, grade_level, description, created_by, duration, anti_cheat_enabled, max_violations } = req.body;
        if (!title || !String(title).trim()) {
            return res.status(400).json({ error: "Tên đề thi không được để trống" });
        }
        const antiCheat = Boolean(anti_cheat_enabled);
        const parsedMax = Number(max_violations);
        const safeMaxViolations = Number.isInteger(parsedMax) && parsedMax >= 1 && parsedMax <= 20 ? parsedMax : 3;

        const resolvedSubject = subject || "Toán";
        const normalizedSubject = String(resolvedSubject)
            .trim()
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/^(to\s+chuyen\s+mon|to\s+bo\s+mon|bo\s+mon|to|mon)\s+/i, "")
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "");
        const defaultDuration =
            normalizedSubject === "toan" || normalizedSubject === "toan_hoc" || normalizedSubject === "math"
                ? 90
                : 50;

        const r = await pool.query(
            "INSERT INTO exams (title, subject, grade_level, description, created_by, duration, anti_cheat_enabled, max_violations, is_published) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true) RETURNING *",
            [String(title).trim(), resolvedSubject, grade_level || "12", description || null, created_by, Number(duration) || defaultDuration, antiCheat, safeMaxViolations]
        );
        res.status(201).json(r.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// 2.1 Cấu hình chế độ chống gian lận theo từng đề thi
router.patch("/:id/anti-cheat", checkRole(["teacher", "admin"]), async (req, res) => {
    const { id } = req.params;
    const antiCheat = Boolean(req.body?.anti_cheat_enabled);
    const parsedMax = Number(req.body?.max_violations);
    if (req.body?.max_violations !== undefined && (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 20)) {
        return res.status(400).json({ error: "Số lần vi phạm tối đa phải là số nguyên từ 1 đến 20" });
    }
    const safeMaxViolations = Number.isInteger(parsedMax) && parsedMax >= 1 && parsedMax <= 20 ? parsedMax : 3;

    try {
        const r = await pool.query(
            "UPDATE exams SET anti_cheat_enabled = $1, max_violations = $2, updated_at = NOW() WHERE id = $3 RETURNING id, title, anti_cheat_enabled, max_violations",
            [antiCheat, safeMaxViolations, id]
        );
        if (r.rowCount === 0) return res.status(404).json({ error: "Không tìm thấy đề thi" });
        res.json({ success: true, exam: r.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// 3.1 Lấy chi tiết đề cho Học sinh làm bài (Ẩn tuyệt đối is_correct, short_answer, explanation và imageNote)
router.get("/:id", async (req, res) => {
    const { id } = req.params;
    if (id === "internal" || id === "banks") return;
    try {
        const examRes = await pool.query("SELECT * FROM exams WHERE id = $1", [id]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: "Không tìm thấy đề thi" });

        const questionsRes = await pool.query(
            `
            SELECT q.id,
                   q.text,
                   COALESCE(q.question_type, 'multiple_choice') AS question_type,
                   q.svg_code AS "svgCode",
                   q.image_url AS "imageUrl",
                   q.image_url,
                   q.points,
                   q.order_index,
                   COALESCE(
                       json_agg(json_build_object('id', o.id, 'code', o.code, 'text', o.text) ORDER BY o.code)
                       FILTER (WHERE o.id IS NOT NULL),
                       '[]'
                   ) AS options
            FROM questions q
            LEFT JOIN question_options o ON q.id = o.question_id
            WHERE q.id IN (SELECT question_id FROM exam_questions WHERE exam_id = $1)
            GROUP BY q.id
            ORDER BY
                CASE COALESCE(q.question_type, 'multiple_choice')
                    WHEN 'multiple_choice' THEN 1
                    WHEN 'true_false' THEN 2
                    WHEN 'short_answer' THEN 3
                    ELSE 4
                END ASC,
                q.order_index ASC,
                q.created_at ASC
            `,
            [id]
        );
        res.json({ exam: examRes.rows[0], questions: questionsRes.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// 3.2 Lấy chi tiết đề kèm đáp án chuẩn (Dùng nội bộ cho Chấm điểm / Xem lại / Giáo viên sửa đề)
router.get("/internal/:id/answers", async (req, res) => {
    const { id } = req.params;
    try {
        const examRes = await pool.query("SELECT * FROM exams WHERE id = $1", [id]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: "Không tìm thấy đề thi" });

        const questionsRes = await pool.query(
            `
            SELECT q.id,
                   q.text,
                   COALESCE(q.question_type, 'multiple_choice') AS question_type,
                   q.short_answer,
                   q.explanation,
                   q.svg_code AS "svgCode",
                   q.image_url AS "imageUrl",
                   q.image_url,
                   q.image_note AS "imageNote",
                   q.points,
                   q.order_index,
                   COALESCE(
                       json_agg(json_build_object('id', o.id, 'code', o.code, 'text', o.text, 'is_correct', o.is_correct) ORDER BY o.code)
                       FILTER (WHERE o.id IS NOT NULL),
                       '[]'
                   ) AS options
            FROM questions q
            LEFT JOIN question_options o ON q.id = o.question_id
            WHERE q.id IN (SELECT question_id FROM exam_questions WHERE exam_id = $1)
            GROUP BY q.id
            ORDER BY
                CASE COALESCE(q.question_type, 'multiple_choice')
                    WHEN 'multiple_choice' THEN 1
                    WHEN 'true_false' THEN 2
                    WHEN 'short_answer' THEN 3
                    ELSE 4
                END ASC,
                q.order_index ASC,
                q.created_at ASC
            `,
            [id]
        );
        res.json({ exam: examRes.rows[0], questions: questionsRes.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// 4. Quản lý câu hỏi trong đề
router.post("/:id/questions", checkRole(["teacher", "admin"]), async (req, res) => {
    const exam_id = req.params.id;
    const check = validateQuestionPayload(req.body);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const q = await client.query(
            "INSERT INTO questions (text, question_type, short_answer, explanation, svg_code, image_url, image_note, points) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
            [String(req.body.text ?? req.body.content).trim(), check.question_type, check.short_answer, check.explanation, check.svg_code, check.image_url, check.image_note, check.points]
        );
        const qId = q.rows[0].id;
        await client.query("INSERT INTO exam_questions (exam_id, question_id) VALUES ($1, $2)", [exam_id, qId]);

        for (const opt of check.options) {
            await client.query(
                "INSERT INTO question_options (question_id, code, text, is_correct) VALUES ($1, $2, $3, $4)",
                [qId, opt.code, opt.text, opt.is_correct]
            );
        }
        await client.query("COMMIT");
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.post("/:id/questions-batch", checkRole(["teacher", "admin"]), async (req, res) => {
    const exam_id = req.params.id;
    const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
    if (rawQuestions.length === 0) {
        return res.status(400).json({ error: "Danh sách câu hỏi không được rỗng" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        for (let idx = 0; idx < rawQuestions.length; idx++) {
            const qData = rawQuestions[idx];
            const check = validateQuestionPayload(qData);
            if (!check.ok) {
                throw new Error(`Câu ${idx + 1}: ${check.error}`);
            }

            const q = await client.query(
                "INSERT INTO questions (text, question_type, short_answer, explanation, svg_code, image_url, image_note, points, order_index) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
                [String(qData.text ?? qData.content).trim(), check.question_type, check.short_answer, check.explanation, check.svg_code, check.image_url, check.image_note, check.points, idx + 1]
            );
            const qId = q.rows[0].id;
            await client.query("INSERT INTO exam_questions (exam_id, question_id) VALUES ($1, $2)", [exam_id, qId]);

            for (const opt of check.options) {
                await client.query(
                    "INSERT INTO question_options (question_id, code, text, is_correct) VALUES ($1, $2, $3, $4)",
                    [qId, opt.code, opt.text, opt.is_correct]
                );
            }
        }
        await client.query("COMMIT");
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.put("/questions/:qId", checkRole(["teacher", "admin"]), async (req, res) => {
    const { qId } = req.params;
    const { text, explanation } = req.body;
    const rawImageUrl = req.body.imageUrl !== undefined ? req.body.imageUrl : req.body.image_url;
    const rawSvgCode = req.body.svgCode !== undefined ? req.body.svgCode : req.body.svg_code;
    const rawImageNote = req.body.imageNote !== undefined ? req.body.imageNote : req.body.image_note;
    try {
        const sets: string[] = [];
        const vals: any[] = [];
        if (text !== undefined) {
            vals.push(String(text ?? "").trim());
            sets.push(`text = $${vals.length}`);
        }
        if (explanation !== undefined) {
            const cleanExp = String(explanation ?? "").trim();
            vals.push(cleanExp || null);
            sets.push(`explanation = $${vals.length}`);
        }
        if (rawImageUrl !== undefined) {
            const imgCheck = sanitizeImageUrl(rawImageUrl);
            if (!imgCheck.ok) return res.status(400).json({ error: imgCheck.error });
            vals.push(imgCheck.value);
            sets.push(`image_url = $${vals.length}`);
        }
        if (rawSvgCode !== undefined) {
            const svgCheck = sanitizeSvgCode(rawSvgCode);
            if (!svgCheck.ok) return res.status(400).json({ error: svgCheck.error });
            vals.push(svgCheck.value);
            sets.push(`svg_code = $${vals.length}`);
        }
        if (rawImageNote !== undefined) {
            vals.push(sanitizeImageNote(rawImageNote));
            sets.push(`image_note = $${vals.length}`);
        }
        if (sets.length === 0) {
            return res.status(400).json({ error: "Không có dữ liệu cần cập nhật" });
        }
        vals.push(qId);
        await pool.query(`UPDATE questions SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);
        const examResult = await pool.query("SELECT exam_id FROM exam_questions WHERE question_id = $1", [qId]);
        if ((examResult.rowCount ?? 0) > 0) triggerRegrade(examResult.rows[0].exam_id);
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Cập nhật hoặc xóa hình minh họa (imageUrl / svgCode / imageNote) cho câu hỏi
router.patch("/questions/:qId/image", checkRole(["teacher", "admin"]), async (req, res) => {
    const { qId } = req.params;
    const hasImg = req.body?.imageUrl !== undefined || req.body?.image_url !== undefined;
    const hasSvg = req.body?.svgCode !== undefined || req.body?.svg_code !== undefined;
    const hasNote = req.body?.imageNote !== undefined || req.body?.image_note !== undefined;

    const sets: string[] = [];
    const vals: any[] = [];
    let outImageUrl: string | null | undefined;
    let outSvgCode: string | null | undefined;
    let outImageNote: string | null | undefined;

    if (hasImg) {
        const imgCheck = sanitizeImageUrl(req.body?.imageUrl !== undefined ? req.body.imageUrl : req.body.image_url);
        if (!imgCheck.ok) return res.status(400).json({ error: imgCheck.error });
        vals.push(imgCheck.value);
        sets.push(`image_url = $${vals.length}`);
        outImageUrl = imgCheck.value;
    }
    if (hasSvg) {
        const svgCheck = sanitizeSvgCode(req.body?.svgCode !== undefined ? req.body.svgCode : req.body.svg_code);
        if (!svgCheck.ok) return res.status(400).json({ error: svgCheck.error });
        vals.push(svgCheck.value);
        sets.push(`svg_code = $${vals.length}`);
        outSvgCode = svgCheck.value;
    }
    if (hasNote) {
        const cleanNote = sanitizeImageNote(req.body?.imageNote !== undefined ? req.body.imageNote : req.body.image_note);
        vals.push(cleanNote);
        sets.push(`image_note = $${vals.length}`);
        outImageNote = cleanNote;
    }

    if (sets.length === 0) {
        return res.status(400).json({ error: "Thiếu dữ liệu hình ảnh cần cập nhật" });
    }

    try {
        vals.push(qId);
        await pool.query(`UPDATE questions SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);
        res.json({ success: true, imageUrl: outImageUrl, image_url: outImageUrl, svgCode: outSvgCode, imageNote: outImageNote });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.put("/options/:optId", checkRole(["teacher", "admin"]), async (req, res) => {
    const { optId } = req.params;
    const { text } = req.body;
    try {
        const optResult = await pool.query("SELECT question_id FROM question_options WHERE id = $1", [optId]);
        if ((optResult.rowCount ?? 0) === 0) return res.status(404).json({ error: "Không thấy phương án" });

        const qId = optResult.rows[0].question_id;
        await pool.query("UPDATE question_options SET text = $1 WHERE id = $2", [String(text ?? "").trim(), optId]);

        const examResult = await pool.query("SELECT exam_id FROM exam_questions WHERE question_id = $1", [qId]);
        if ((examResult.rowCount ?? 0) > 0) triggerRegrade(examResult.rows[0].exam_id);
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Cập nhật đáp án đúng cho Phần I (4 lựa chọn: chỉ 1 đáp án đúng)
router.patch("/questions/:qId/correct-option", checkRole(["teacher", "admin"]), async (req, res) => {
    const { qId } = req.params;
    const { correctOptionCode } = req.body;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const examResult = await client.query("SELECT exam_id FROM exam_questions WHERE question_id = $1", [qId]);
        await client.query("UPDATE question_options SET is_correct = false WHERE question_id = $1", [qId]);
        await client.query("UPDATE question_options SET is_correct = true WHERE question_id = $1 AND code = $2", [qId, correctOptionCode]);
        await client.query("COMMIT");
        if ((examResult.rowCount ?? 0) > 0) triggerRegrade(examResult.rows[0].exam_id);
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// Cập nhật mệnh đề Đúng/Sai cho từng ý a, b, c, d ở Phần II
router.patch("/options/:optId/correct", checkRole(["teacher", "admin"]), async (req, res) => {
    const { optId } = req.params;
    const { is_correct } = req.body;
    try {
        const optResult = await pool.query("SELECT question_id FROM question_options WHERE id = $1", [optId]);
        if ((optResult.rowCount ?? 0) === 0) return res.status(404).json({ error: "Không tìm thấy mệnh đề" });
        const qId = optResult.rows[0].question_id;

        await pool.query("UPDATE question_options SET is_correct = $1 WHERE id = $2", [Boolean(is_correct), optId]);
        const examResult = await pool.query("SELECT exam_id FROM exam_questions WHERE question_id = $1", [qId]);
        if ((examResult.rowCount ?? 0) > 0) triggerRegrade(examResult.rows[0].exam_id);
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// Cập nhật đáp số chuẩn cho câu Trả lời ngắn ở Phần III
router.patch("/questions/:qId/short-answer", checkRole(["teacher", "admin"]), async (req, res) => {
    const { qId } = req.params;
    const cleanAns = normalizeShortAnswerInput(req.body?.short_answer);
    if (!cleanAns || cleanAns.length > 4 || !SHORT_ANS_REGEX.test(cleanAns)) {
        return res.status(400).json({ error: "Đáp số phải là số hợp lệ, tối đa 4 ký tự (VD: -2,5)" });
    }
    try {
        await pool.query("UPDATE questions SET short_answer = $1 WHERE id = $2", [cleanAns, qId]);
        const examResult = await pool.query("SELECT exam_id FROM exam_questions WHERE question_id = $1", [qId]);
        if ((examResult.rowCount ?? 0) > 0) triggerRegrade(examResult.rows[0].exam_id);
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.delete("/:id", checkRole(["teacher", "admin"]), async (req, res) => {
    const { id } = req.params;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const qIdsRes = await client.query("SELECT question_id FROM exam_questions WHERE exam_id = $1", [id]);
        const qIds = qIdsRes.rows.map((r) => r.question_id);
        if (qIds.length > 0) {
            await client.query("DELETE FROM question_options WHERE question_id = ANY($1::uuid[])", [qIds]);
            await client.query("DELETE FROM exam_questions WHERE exam_id = $1", [id]);
            await client.query("DELETE FROM questions WHERE id = ANY($1::uuid[])", [qIds]);
        }
        await client.query("DELETE FROM exams WHERE id = $1", [id]);
        await client.query("COMMIT");
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// --- NGÂN HÀNG CÂU HỎI CHUẨN GDPT 2018 (QUESTION BANKS) ---

router.get("/banks/list/subjects", checkRole(["teacher", "admin"]), async (_req, res) => {
    try {
        const r = await pool.query("SELECT DISTINCT subject FROM question_banks ORDER BY subject");
        res.json(r.rows.map((row) => row.subject));
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.get("/banks/subject/:subject", checkRole(["teacher", "admin"]), async (req, res) => {
    const { subject } = req.params;
    const { grade_level, question_type } = req.query;
    try {
        const params: any[] = [subject];
        let whereClause = "WHERE b.subject = $1";
        if (grade_level && grade_level !== "all") {
            params.push(String(grade_level));
            whereClause += ` AND COALESCE(b.grade_level, '12') = $${params.length}`;
        }
        if (question_type && question_type !== "all") {
            params.push(String(question_type));
            whereClause += ` AND COALESCE(b.question_type, 'multiple_choice') = $${params.length}`;
        }

        const r = await pool.query(
            `
            SELECT b.id,
                   b.subject,
                   COALESCE(b.grade_level, '12') AS grade_level,
                   COALESCE(b.question_type, 'multiple_choice') AS question_type,
                   b.short_answer,
                   b.explanation,
                   b.svg_code AS "svgCode",
                   b.image_url AS "imageUrl",
                   b.image_url,
                   b.image_note AS "imageNote",
                   b.text,
                   b.points,
                   COALESCE(
                       json_agg(json_build_object('id', o.id, 'code', o.code, 'text', o.text, 'is_correct', o.is_correct) ORDER BY o.code)
                       FILTER (WHERE o.id IS NOT NULL),
                       '[]'
                   ) AS options
            FROM question_banks b
            LEFT JOIN question_bank_options o ON b.id = o.question_bank_id
            ${whereClause}
            GROUP BY b.id
            ORDER BY b.created_at DESC
            `,
            params
        );
        res.json(r.rows);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.post("/banks", checkRole(["teacher", "admin"]), async (req, res) => {
    const { subject, grade_level, text } = req.body;
    if (!subject || !String(subject).trim()) {
        return res.status(400).json({ error: "Vui lòng chọn hoặc nhập tên môn học" });
    }
    const check = validateQuestionPayload(req.body);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const q = await client.query(
            "INSERT INTO question_banks (subject, grade_level, question_type, short_answer, explanation, svg_code, image_url, image_note, text, points) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
            [String(subject).trim(), grade_level || "12", check.question_type, check.short_answer, check.explanation, check.svg_code, check.image_url, check.image_note, String(text ?? req.body.content).trim(), check.points]
        );
        const qId = q.rows[0].id;
        for (const opt of check.options) {
            await client.query(
                "INSERT INTO question_bank_options (question_bank_id, code, text, is_correct) VALUES ($1, $2, $3, $4)",
                [qId, opt.code, opt.text, opt.is_correct]
            );
        }
        await client.query("COMMIT");
        res.json({ success: true, id: qId });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.post("/banks-batch", checkRole(["teacher", "admin"]), async (req, res) => {
    const { subject, grade_level, questions } = req.body;
    if (!subject || !Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: "Cần môn học và danh sách câu hỏi hợp lệ" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        for (let idx = 0; idx < questions.length; idx++) {
            const q = questions[idx];
            const check = validateQuestionPayload(q);
            if (!check.ok) {
                throw new Error(`Câu ${idx + 1}: ${check.error}`);
            }

            const qResult = await client.query(
                "INSERT INTO question_banks (subject, grade_level, question_type, short_answer, explanation, svg_code, image_url, image_note, text, points) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
                [String(subject).trim(), q.grade_level || grade_level || "12", check.question_type, check.short_answer, check.explanation, check.svg_code, check.image_url, check.image_note, String(q.text ?? q.content).trim(), check.points]
            );
            const qId = qResult.rows[0].id;

            for (const opt of check.options) {
                await client.query(
                    "INSERT INTO question_bank_options (question_bank_id, code, text, is_correct) VALUES ($1, $2, $3, $4)",
                    [qId, opt.code, opt.text, opt.is_correct]
                );
            }
        }
        await client.query("COMMIT");
        res.json({ success: true, count: questions.length });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.put("/banks/:id", checkRole(["teacher", "admin"]), async (req, res) => {
    const { id } = req.params;
    const { subject, grade_level, text } = req.body;
    const check = validateQuestionPayload(req.body);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query(
            "UPDATE question_banks SET subject = $1, grade_level = $2, question_type = $3, short_answer = $4, explanation = $5, svg_code = $6, image_url = $7, image_note = $8, text = $9, points = $10 WHERE id = $11",
            [String(subject).trim(), grade_level || "12", check.question_type, check.short_answer, check.explanation, check.svg_code, check.image_url, check.image_note, String(text ?? req.body.content).trim(), check.points, id]
        );
        await client.query("DELETE FROM question_bank_options WHERE question_bank_id = $1", [id]);
        for (const opt of check.options) {
            await client.query(
                "INSERT INTO question_bank_options (question_bank_id, code, text, is_correct) VALUES ($1, $2, $3, $4)",
                [id, opt.code, opt.text, opt.is_correct]
            );
        }
        await client.query("COMMIT");
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.delete("/banks/:id", checkRole(["teacher", "admin"]), async (req, res) => {
    const { id } = req.params;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("DELETE FROM question_bank_options WHERE question_bank_id = $1", [id]);
        await client.query("DELETE FROM question_banks WHERE id = $1", [id]);
        await client.query("COMMIT");
        res.json({ success: true });
    } catch (err: any) {
        await client.query("ROLLBACK");
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

app.get("/exams/owner/:ownerId", async (req, res) => {
    try {
        const { ownerId } = req.params;
        const result = await pool.query("SELECT * FROM exams WHERE created_by = $1 ORDER BY created_at DESC", [ownerId]);
        res.json(result.rows);
    } catch {
        res.status(500).json({ error: "Lỗi máy chủ khi lấy danh sách đề" });
    }
});

app.use("/", router);

const port = process.env.PORT || 3003;
app.listen(port, () => console.log(`Exam Service (THPT GDPT 2018) ready on ${port}`));
