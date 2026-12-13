import crypto from "node:crypto";
import {
  ApiAuthError,
  hasServiceAccount,
  getAdminAccessToken,
  verifyAuthUser,
  firestoreGetDoc,
  firestoreListCollection,
  firestoreCommitWrites,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import {
  mergeQuestionsWithAnswerKeys,
  gradeQuestionsGdpt2018Server
} from "./_examLogic.js";

function sanitizeViolations(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100);
}

export default async function handler(req, res) {
  // Health & security configuration status check (used by Admin Overview)
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      serverGradingReady: hasServiceAccount(),
      aiParserReady: Boolean(process.env.GEMINI_API_KEY)
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức gửi yêu cầu không được hỗ trợ." });
  }

  try {
    const authUser = await verifyAuthUser(req);

    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_GRADING_NOT_CONFIGURED",
        error:
          "Hệ thống chấm bài phía máy chủ chưa được kích hoạt. Liên hệ Quản trị viên để bật tính năng này."
      });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const examId = String(body.exam_id || "").trim();
    if (!examId || examId.length > 128 || examId.includes("/")) {
      return res.status(400).json({
        error: "Mã đề thi không hợp lệ. Tải lại trang và thử nộp bài lại."
      });
    }

    const answers =
      body.answers && typeof body.answers === "object" && !Array.isArray(body.answers)
        ? body.answers
        : {};
    const durationSeconds = Math.max(0, Math.min(86400, Number(body.duration_seconds) || 0));
    const violations = sanitizeViolations(body.violations);
    const violationCount = Math.max(
      0,
      Math.min(100, Number(body.violation_count) || violations.length)
    );
    const autoSubmittedReason = body.auto_submitted_reason
      ? String(body.auto_submitted_reason).slice(0, 300)
      : null;

    const adminToken = await getAdminAccessToken();
    const projectId = authUser.projectId;

    const [examDoc, questionDocs, answerKeyDocs] = await Promise.all([
      firestoreGetDoc(projectId, `exams/${examId}`, adminToken),
      firestoreListCollection(projectId, `exams/${examId}/questions`, adminToken),
      firestoreListCollection(projectId, `exams/${examId}/answer_keys`, adminToken)
    ]);

    if (!examDoc.exists || !examDoc.data) {
      return res.status(404).json({
        error: "Không tìm thấy đề thi. Tải lại danh sách đề thi và thử lại."
      });
    }

    const publicQuestions = questionDocs
      .map((d) => ({ id: d.id, ...d.data }))
      .sort((a, b) => (Number(a.order_index) || 0) - (Number(b.order_index) || 0));

    const answerKeysById = {};
    for (const kDoc of answerKeyDocs) {
      answerKeysById[kDoc.id] = kDoc.data;
    }

    const mergedQuestions = mergeQuestionsWithAnswerKeys(publicQuestions, answerKeysById);
    const graded = gradeQuestionsGdpt2018Server(mergedQuestions, answers);

    const submissionId = crypto.randomBytes(12).toString("hex");
    const examData = examDoc.data;

    const submissionPayload = {
      exam_id: examId,
      title: String(examData.title || ""),
      subject: String(examData.subject || ""),
      grade_level: String(examData.grade_level || "12"),
      user_id: authUser.uid,
      answers,
      duration_seconds: durationSeconds,
      violations,
      violation_count: violationCount,
      auto_submitted_reason: autoSubmittedReason,
      score: graded.score,
      raw_earned: graded.raw_earned,
      raw_max: graded.raw_max,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      graded_by: "server",
      breakdown: graded.breakdown,
      review: graded.review,
      created_at: new Date()
    };

    const writes = [
      {
        update: {
          name: firestoreDocName(projectId, `submissions/${submissionId}`),
          fields: toFirestoreFields(submissionPayload)
        },
        currentDocument: { exists: false }
      },
      {
        delete: firestoreDocName(projectId, `drafts/${examId}_${authUser.uid}`)
      }
    ];

    await firestoreCommitWrites(projectId, writes, adminToken);

    return res.status(200).json({
      id: submissionId,
      score: graded.score,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      graded_by: "server"
    });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("[submit-exam] Error:", err);
    return res.status(500).json({
      error:
        "Chưa gửi được bài làm do kết nối gián đoạn. Câu trả lời đã được lưu nháp; kiểm tra mạng và bấm Nộp bài lại."
    });
  }
}
