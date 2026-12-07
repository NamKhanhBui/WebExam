import express from "express";
import { Pool } from "pg";
import cors from "cors";
import jwt from "jsonwebtoken";
import axios from "axios";

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000
});

const JWT_SECRET = process.env.JWT_SECRET || "khanh_secret_key_2026";
const RESULT_SERVICE_URL = process.env.RESULT_SERVICE_URL || "http://result-service:3005";
const EXAM_SERVICE_URL = process.env.EXAM_SERVICE_URL || "http://exam-service:3003";

const http = axios.create({ timeout: 5000 });

// Non-destructive schema migration for anti-cheating violation logs
const initDB = async () => {
    try {
        await pool.query(`ALTER TABLE submissions ADD COLUMN IF NOT EXISTS violation_count INT DEFAULT 0;`);
        await pool.query(`ALTER TABLE submissions ADD COLUMN IF NOT EXISTS violations JSONB DEFAULT '[]'::jsonb;`);
        await pool.query(`ALTER TABLE submissions ADD COLUMN IF NOT EXISTS auto_submitted_reason TEXT NULL;`);
        console.log("Submission DB schema verified for Anti-Cheat violation tracking");
    } catch (err: any) {
        console.error("Submission DB migration warning:", err.message);
    }
};
initDB();

const ALLOWED_VIOLATION_TYPES = new Set([
    "tab_switch",
    "window_blur",
    "fullscreen_exit",
    "copy_paste",
    "context_menu",
    "devtools_open"
]);

const ALLOWED_AUTO_REASONS = new Set(["violation_limit", "timeout"]);

function sanitizeViolations(raw: any): Array<{ type: string; label: string; detail: string; timestamp: string }> {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 50).map((item: any) => {
        const type = ALLOWED_VIOLATION_TYPES.has(item?.type) ? String(item.type) : "tab_switch";
        const label = String(item?.label ?? "Vi phạm quy chế thi").trim().slice(0, 120);
        const detail = String(item?.detail ?? "").trim().slice(0, 240);
        const parsedDate = item?.timestamp ? new Date(item.timestamp) : new Date();
        const timestamp = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();
        return { type, label, detail, timestamp };
    });
}

function checkStaffRole(req: any, res: any, next: any) {
    const rolesHeader = req.headers["x-user-roles"] || "";
    const headerRoles = typeof rolesHeader === "string" ? rolesHeader.split(",").map((r) => r.trim()) : [];
    if (headerRoles.includes("admin") || headerRoles.includes("teacher")) {
        return next();
    }
    const auth = req.headers.authorization;
    if (auth && auth.startsWith("Bearer ")) {
        try {
            const decoded: any = jwt.verify(auth.split(" ")[1], JWT_SECRET);
            const roles = Array.isArray(decoded?.roles)
                ? decoded.roles
                : decoded?.role
                ? [decoded.role]
                : [];
            if (roles.includes("admin") || roles.includes("teacher")) {
                return next();
            }
        } catch {
            // fall through to 403
        }
    }
    return res.status(403).json({ error: "Chỉ quản trị viên hoặc giáo viên mới có quyền xem nhật ký vi phạm" });
}

app.use((req, _res, next) => {
    console.log(`>>> [SUBMISSION-SERVICE] ${req.method} ${req.url}`);
    next();
});

// Chuẩn hóa và đối chiếu đáp số Phần III (Trả lời ngắn - điền đáp số)
function isShortAnswerEqual(studentVal: any, correctVal: any): boolean {
    const sRaw = String(studentVal ?? "").trim().replace(/\s+/g, "");
    const cRaw = String(correctVal ?? "").trim().replace(/\s+/g, "");
    if (!sRaw || !cRaw) return false;

    const sNorm = sRaw.replace(/,/g, ".");
    const cNorm = cRaw.replace(/,/g, ".");
    if (sNorm.toLowerCase() === cNorm.toLowerCase()) return true;

    const sNum = Number(sNorm);
    const cNum = Number(cNorm);
    if (Number.isFinite(sNum) && Number.isFinite(cNum)) {
        return Math.abs(sNum - cNum) < 1e-9;
    }
    return false;
}

// Thang điểm bậc thang chuẩn Bộ GD&ĐT cho câu Đúng/Sai 4 ý (Phần II)
function calcTrueFalseRatio(matchedCount: number): number {
    if (matchedCount >= 4) return 1.0;
    if (matchedCount === 3) return 0.5;
    if (matchedCount === 2) return 0.25;
    if (matchedCount === 1) return 0.1;
    return 0;
}

function defaultWeightForType(qType: string): number {
    if (qType === "true_false") return 1.0;
    if (qType === "short_answer") return 0.5;
    return 0.25;
}

// Bộ chấm điểm dùng chung cho Nộp bài, Chấm lại ngầm (Regrade) và Xem lại chi tiết (Review)
function evaluateSubmission(questions: any[], rawAnswers: any) {
    const answers =
        rawAnswers && typeof rawAnswers === "string"
            ? (() => {
                  try {
                      return JSON.parse(rawAnswers);
                  } catch {
                      return {};
                  }
              })()
            : rawAnswers && typeof rawAnswers === "object"
            ? rawAnswers
            : {};

    let correct_count = 0;
    let totalEarned = 0;
    let totalMax = 0;

    const breakdown: Record<string, { count: number; earned: number; max: number }> = {
        multiple_choice: { count: 0, earned: 0, max: 0 },
        true_false: { count: 0, earned: 0, max: 0 },
        short_answer: { count: 0, earned: 0, max: 0 }
    };

    const review = (questions || []).map((q: any) => {
        const qType: string = q.question_type || "multiple_choice";
        const maxPoints = Number(q.points) > 0 ? Number(q.points) : defaultWeightForType(qType);
        totalMax += maxPoints;
        if (!breakdown[qType]) breakdown[qType] = { count: 0, earned: 0, max: 0 };
        breakdown[qType].count += 1;
        breakdown[qType].max += maxPoints;

        // PHẦN III: Trả lời ngắn (Điền đáp số)
        if (qType === "short_answer") {
            const studentAnswer =
                answers[q.id] !== undefined && answers[q.id] !== null
                    ? String(answers[q.id]).trim()
                    : "";
            const correctAnswer = q.short_answer ? String(q.short_answer).trim() : "";
            const isCorrect = isShortAnswerEqual(studentAnswer, correctAnswer);
            const earnedPoints = isCorrect ? maxPoints : 0;

            if (isCorrect) correct_count += 1;
            totalEarned += earnedPoints;
            breakdown[qType].earned += earnedPoints;

            return {
                id: q.id,
                question_type: "short_answer",
                text: q.text,
                explanation: q.explanation || null,
                svgCode: q.svgCode || null,
                imageUrl: q.imageUrl || q.image_url || null,
                image_url: q.imageUrl || q.image_url || null,
                options: [],
                studentChoice: studentAnswer || null,
                correctChoice: correctAnswer || null,
                isCorrect,
                earnedPoints: Math.round(earnedPoints * 100) / 100,
                maxPoints: Math.round(maxPoints * 100) / 100
            };
        }

        // PHẦN II: Trắc nghiệm Đúng / Sai (4 ý a, b, c, d)
        if (qType === "true_false") {
            const rawMap =
                answers[q.id] && typeof answers[q.id] === "object" && !Array.isArray(answers[q.id])
                    ? answers[q.id]
                    : {};

            const opts = Array.isArray(q.options) ? q.options : [];
            let matchedCount = 0;

            const statements = opts.map((o: any) => {
                const codeKey = String(o.code || "");
                const rawChoice =
                    rawMap[codeKey] !== undefined
                        ? rawMap[codeKey]
                        : rawMap[codeKey.toLowerCase()];
                const studentValue = typeof rawChoice === "boolean" ? rawChoice : null;
                const correctValue = Boolean(o.is_correct);
                const isMatch = studentValue !== null && studentValue === correctValue;
                if (isMatch) matchedCount += 1;

                return {
                    code: codeKey,
                    text: o.text,
                    studentValue,
                    correctValue,
                    isMatch
                };
            });

            const ratio =
                opts.length === 4
                    ? calcTrueFalseRatio(matchedCount)
                    : opts.length > 0
                    ? matchedCount / opts.length
                    : 0;
            const earnedPoints = maxPoints * ratio;
            const isCorrect = opts.length > 0 && matchedCount === opts.length;

            if (isCorrect) correct_count += 1;
            totalEarned += earnedPoints;
            breakdown[qType].earned += earnedPoints;

            return {
                id: q.id,
                question_type: "true_false",
                text: q.text,
                explanation: q.explanation || null,
                svgCode: q.svgCode || null,
                imageUrl: q.imageUrl || q.image_url || null,
                image_url: q.imageUrl || q.image_url || null,
                options: opts.map((o: any) => ({ code: o.code, text: o.text })),
                statements,
                matchedCount,
                totalStatements: opts.length,
                isCorrect,
                earnedPoints: Math.round(earnedPoints * 100) / 100,
                maxPoints: Math.round(maxPoints * 100) / 100
            };
        }

        // PHẦN I: Trắc nghiệm 4 phương án lựa chọn A, B, C, D
        const opts = Array.isArray(q.options) ? q.options : [];
        const correctOpt = opts.find((opt: any) => opt.is_correct === true);
        const studentChoice =
            typeof answers[q.id] === "string" ? answers[q.id].trim().toUpperCase() : null;
        const isCorrect = Boolean(
            correctOpt &&
                studentChoice &&
                studentChoice === String(correctOpt.code).trim().toUpperCase()
        );
        const earnedPoints = isCorrect ? maxPoints : 0;

        if (isCorrect) correct_count += 1;
        totalEarned += earnedPoints;
        breakdown.multiple_choice.earned += earnedPoints;

        return {
            id: q.id,
            question_type: "multiple_choice",
            text: q.text,
            explanation: q.explanation || null,
            svgCode: q.svgCode || null,
            imageUrl: q.imageUrl || q.image_url || null,
            image_url: q.imageUrl || q.image_url || null,
            options: opts.map((o: any) => ({ code: o.code, text: o.text })),
            studentChoice: studentChoice || null,
            correctChoice: correctOpt ? correctOpt.code : null,
            isCorrect,
            earnedPoints: Math.round(earnedPoints * 100) / 100,
            maxPoints: Math.round(maxPoints * 100) / 100
        };
    });

    const score =
        totalMax > 0 ? Math.round((totalEarned / totalMax) * 10 * 100) / 100 : 0;

    return {
        correct_count,
        total_questions: (questions || []).length,
        raw_earned: Math.round(totalEarned * 100) / 100,
        raw_max: Math.round(totalMax * 100) / 100,
        score,
        breakdown,
        review
    };
}

// --- 1.1 ENDPOINT NỘP BÀI (POST /) ---
app.post("/", async (req, res) => {
    const { exam_id, user_id, answers, duration_seconds, violations, violation_count, auto_submitted_reason } = req.body;
    if (!exam_id || !user_id || answers === undefined) {
        return res.status(400).json({ error: "Dữ liệu nộp bài bị thiếu" });
    }

    const cleanViolations = sanitizeViolations(violations);
    const parsedCount = Number(violation_count);
    const safeViolationCount = Math.max(
        cleanViolations.length,
        Number.isInteger(parsedCount) && parsedCount >= 0 ? Math.min(parsedCount, 50) : 0
    );
    const safeAutoReason = ALLOWED_AUTO_REASONS.has(auto_submitted_reason) ? String(auto_submitted_reason) : null;

    try {
        const examRes = await http.get(`${EXAM_SERVICE_URL}/internal/${exam_id}/answers`);
        const questions = examRes.data.questions || [];
        const graded = evaluateSubmission(questions, answers);

        let submissionId;
        const checkDraft = await pool.query(
            "SELECT id FROM submissions WHERE exam_id = $1 AND user_id = $2 AND status = 'draft' ORDER BY created_at DESC LIMIT 1",
            [exam_id, user_id]
        );

        if (checkDraft.rows.length > 0) {
            submissionId = checkDraft.rows[0].id;
            await pool.query(
                "UPDATE submissions SET answers = $1, duration_seconds = $2, violation_count = $3, violations = $4::jsonb, auto_submitted_reason = $5, status = 'completed' WHERE id = $6",
                [JSON.stringify(answers), duration_seconds || 0, safeViolationCount, JSON.stringify(cleanViolations), safeAutoReason, submissionId]
            );
        } else {
            const result = await pool.query(
                "INSERT INTO submissions (exam_id, user_id, answers, duration_seconds, violation_count, violations, auto_submitted_reason, status, created_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'completed', NOW()) RETURNING id",
                [exam_id, user_id, JSON.stringify(answers), duration_seconds || 0, safeViolationCount, JSON.stringify(cleanViolations), safeAutoReason]
            );
            submissionId = result.rows[0].id;
        }

        http.post(`${RESULT_SERVICE_URL}/`, {
            submission_id: submissionId,
            exam_id,
            user_id,
            correct_count: graded.correct_count,
            total_questions: graded.total_questions,
            score: graded.score
        }).catch((err) => console.error("!!! Lỗi gửi điểm sang Result Service:", err.message));

        res.status(201).json({
            message: "Nộp bài thành công",
            submission_id: submissionId,
            score: graded.score,
            raw_earned: graded.raw_earned,
            raw_max: graded.raw_max,
            violation_count: safeViolationCount,
            auto_submitted_reason: safeAutoReason
        });
    } catch (err: any) {
        console.error("!!! Lỗi nộp bài:", err.message);
        res.status(500).json({ error: "Lỗi hệ thống khi nộp bài" });
    }
});

// --- 1.2 ENDPOINT LƯU NHÁP (POST /autosave) ---
app.post("/autosave", async (req, res) => {
    const { exam_id, user_id, answers, duration_seconds, violations, violation_count } = req.body;
    if (!exam_id || !user_id) return res.status(400).json({ error: "Thiếu exam_id hoặc user_id" });

    const cleanViolations = sanitizeViolations(violations);
    const parsedCount = Number(violation_count);
    const safeViolationCount = Math.max(
        cleanViolations.length,
        Number.isInteger(parsedCount) && parsedCount >= 0 ? Math.min(parsedCount, 50) : 0
    );

    try {
        const checkDraft = await pool.query(
            "SELECT id FROM submissions WHERE exam_id = $1 AND user_id = $2 AND status = 'draft' ORDER BY created_at DESC LIMIT 1",
            [exam_id, user_id]
        );

        if (checkDraft.rows.length > 0) {
            await pool.query(
                "UPDATE submissions SET answers = $1, duration_seconds = $2, violation_count = GREATEST(COALESCE(violation_count, 0), $3), violations = $4::jsonb WHERE id = $5",
                [JSON.stringify(answers || {}), duration_seconds || 0, safeViolationCount, JSON.stringify(cleanViolations), checkDraft.rows[0].id]
            );
        } else {
            await pool.query(
                "INSERT INTO submissions (exam_id, user_id, answers, duration_seconds, violation_count, violations, status, created_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'draft', NOW())",
                [exam_id, user_id, JSON.stringify(answers || {}), duration_seconds || 0, safeViolationCount, JSON.stringify(cleanViolations)]
            );
        }
        res.status(200).json({ message: "Đã lưu nháp" });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// --- 1.3 ENDPOINT LẤY & XÓA BẢN NHÁP ---
app.get("/draft/:exam_id/:user_id", async (req, res) => {
    const { exam_id, user_id } = req.params;
    try {
        const draft = await pool.query(
            "SELECT answers, duration_seconds, COALESCE(violation_count, 0) AS violation_count, COALESCE(violations, '[]'::jsonb) AS violations FROM submissions WHERE exam_id = $1 AND user_id = $2 AND status = 'draft' ORDER BY created_at DESC LIMIT 1",
            [exam_id, user_id]
        );
        return res.status(200).json(draft.rows.length > 0 ? draft.rows[0] : null);
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

app.delete("/draft/:exam_id/:user_id", async (req, res) => {
    const { exam_id, user_id } = req.params;
    try {
        await pool.query(
            "DELETE FROM submissions WHERE exam_id = $1 AND user_id = $2 AND status = 'draft'",
            [exam_id, user_id]
        );
        return res.status(200).json({ success: true });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// --- 2. LẤY LỊCH SỬ THI ---
app.get("/my", async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth) return res.status(401).json({ error: "Thiếu Token" });
    try {
        const token = auth.split(" ")[1];
        const decoded: any = jwt.verify(token, JWT_SECRET);

        const r = await pool.query(
            "SELECT * FROM submissions WHERE user_id = $1 AND status = 'completed' ORDER BY created_at DESC",
            [decoded.id]
        );

        const subs = await Promise.all(
            r.rows.map(async (sub) => {
                try {
                    const resSc = await http.get(`${RESULT_SERVICE_URL}/submission/${sub.id}`);
                    return { ...sub, score: resSc.data.score };
                } catch {
                    return { ...sub, score: null };
                }
            })
        );
        res.json(subs);
    } catch {
        res.status(401).json({ error: "Token không hợp lệ" });
    }
});

// --- 3. TÍNH NĂNG CHẤM LẠI TOÀN BỘ (BACKGROUND PROCESSING CHUẨN GDPT 2018) ---
app.post("/regrade/:examId", async (req, res) => {
    const { examId } = req.params;
    res.json({ success: true, message: "Hệ thống đã nhận lệnh và đang chấm lại theo thang điểm GDPT 2018..." });

    (async () => {
        try {
            const examRes = await http.get(`${EXAM_SERVICE_URL}/internal/${examId}/answers`);
            const questions = examRes.data.questions || [];
            const subRes = await pool.query(
                "SELECT * FROM submissions WHERE exam_id = $1 AND status = 'completed'",
                [examId]
            );
            const allSubmissions = subRes.rows;

            const tasks = allSubmissions.map(async (sub) => {
                try {
                    const graded = evaluateSubmission(questions, sub.answers);
                    return await http.post(`${RESULT_SERVICE_URL}/`, {
                        submission_id: sub.id,
                        exam_id: examId,
                        user_id: sub.user_id,
                        correct_count: graded.correct_count,
                        total_questions: graded.total_questions,
                        score: graded.score
                    });
                } catch (e: any) {
                    console.error(`[RE-GRADE] Lỗi bài ${sub.id}:`, e.message);
                }
            });

            await Promise.allSettled(tasks);
            console.log(`[RE-GRADE] Hoàn tất chấm lại cho ${allSubmissions.length} bài.`);
        } catch (err: any) {
            console.error("!!! [RE-GRADE] Lỗi ngầm:", err.message);
        }
    })();
});

// --- 4. XEM LẠI BÀI LÀM CHI TIẾT THEO 3 PHẦN GDPT 2018 ---
app.get("/review/:id", async (req, res) => {
    try {
        const r = await pool.query("SELECT * FROM submissions WHERE id = $1", [req.params.id]);
        if (r.rows.length === 0) return res.status(404).json({ error: "Không tìm thấy bài nộp" });
        const sub = r.rows[0];

        const examRes = await http.get(`${EXAM_SERVICE_URL}/internal/${sub.exam_id}/answers`);
        const questions = examRes.data.questions || [];
        const graded = evaluateSubmission(questions, sub.answers);

        res.json({
            title: examRes.data.exam.title,
            subject: examRes.data.exam.subject,
            grade_level: examRes.data.exam.grade_level || "12",
            score: graded.score,
            raw_earned: graded.raw_earned,
            raw_max: graded.raw_max,
            breakdown: graded.breakdown,
            violation_count: sub.violation_count || 0,
            violations: Array.isArray(sub.violations) ? sub.violations : [],
            auto_submitted_reason: sub.auto_submitted_reason || null,
            review: graded.review
        });
    } catch (err: any) {
        console.error("Lỗi tạo Review:", err.message);
        res.status(500).json({ error: "Lỗi hệ thống khi tải chi tiết bài làm" });
    }
});

// --- 4.1 NHẬT KÝ VI PHẠM CHỐNG GIAN LẬN (ADMIN / GIÁO VIÊN) ---
app.get("/admin/violations", checkStaffRole, async (req, res) => {
    const { exam_id, include_clean } = req.query;
    try {
        const params: any[] = [];
        const clauses = ["status = 'completed'"];
        if (include_clean !== "true") {
            clauses.push("(COALESCE(violation_count, 0) > 0 OR auto_submitted_reason = 'violation_limit')");
        }
        if (exam_id && exam_id !== "all") {
            params.push(String(exam_id));
            clauses.push(`exam_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT id, exam_id, user_id, duration_seconds,
                    COALESCE(violation_count, 0)::int AS violation_count,
                    COALESCE(violations, '[]'::jsonb) AS violations,
                    auto_submitted_reason, status, created_at
             FROM submissions
             WHERE ${clauses.join(" AND ")}
             ORDER BY created_at DESC
             LIMIT 200`,
            params
        );
        res.json(r.rows);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

app.get("/exam/:examId/violations", checkStaffRole, async (req, res) => {
    const { examId } = req.params;
    try {
        const r = await pool.query(
            `SELECT id AS submission_id, user_id,
                    COALESCE(violation_count, 0)::int AS violation_count,
                    COALESCE(violations, '[]'::jsonb) AS violations,
                    auto_submitted_reason, created_at
             FROM submissions
             WHERE exam_id = $1 AND status = 'completed'`,
            [examId]
        );
        res.json(r.rows);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

// --- 5. INTERNAL API ---
app.get("/:id", async (req, res) => {
    try {
        const r = await pool.query("SELECT * FROM submissions WHERE id = $1", [req.params.id]);
        if (r.rows.length === 0) return res.status(404).json({ error: "Không tìm thấy bài nộp" });
        res.json(r.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

const port = process.env.PORT || 3004;
app.listen(port, () => console.log(`Submission Service (THPT GDPT 2018) ready on ${port}`));
