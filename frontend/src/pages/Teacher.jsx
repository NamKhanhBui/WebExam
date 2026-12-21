import React, { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import * as XLSX from "xlsx";
import { useAuth } from "../context/AuthContext";
import { useBackgroundImport } from "../context/BackgroundImportContext";
import {
  getExamResultsAndStats,
  getUsersByIds,
  regradeExamSubmissions,
  getExamWithAnswers,
  updateExamQuestionField,
  updateExamOptionText,
  uploadQuestionImageToStorage,
  uploadBankImageToStorage,
  uploadImportedQuestionImages,
  removeQuestionMediaFromFirestore,
  updateExamAntiCheat,
  getExamSessionSecret,
  updateExamSessionSettings,
  setExamCorrectOption,
  setExamTrueFalseOption,
  listExams,
  deleteExam,
  listBankSubjects,
  listBankBySubject,
  createExam,
  addQuestionsBatchToExam,
  createBankQuestionsBatch,
  createBankQuestion,
  updateBankQuestion,
  deleteBankQuestion
} from "../services/firebaseApi";
import { parseExamFile, parseExamFileWithAI } from "../utils/examFileExtractor";
import { stripLeadingQuestionPrefix } from "../utils/pdfAiChunking";
import { revokeQuestionsPreviewUrls } from "../utils/examFigureCropper";
import { runBatchExamImport } from "../utils/multiFileImport";
import { validateTeacherExamSubject } from "../utils/examSubjectDetector";
import {
  filterBankQuestionsBySemester,
  pickMatrixQuestionsBySemester
} from "../utils/semesterBankLogic";
import {
  ExamUploadDropzone,
  ImportedQuestionsEditor,
  ExamFileImportModal
} from "../components/ExamFileImportModal";
import {
  ArrowLeftIcon,
  DownloadIcon,
  RefreshCwIcon,
  BarChartIcon,
  EditIcon,
  TrashIcon,
  ShuffleIcon,
  SaveIcon,
  UploadIcon,
  SearchIcon,
  CheckCircleIcon,
  PlusCircleIcon,
  DatabaseIcon,
  FolderIcon,
  ClockIcon,
  XIcon,
  ShieldIcon,
  EyeIcon
} from "../components/Icons";
import {
  useFeedback,
  EmptyState,
  ErrorState,
  TableSkeleton
} from "../components/Feedback";
import { MathText } from "../components/MathText";
import { RichTextToolbar } from "../components/RichTextToolbar";
import { hasRichFormatting } from "../utils/inlineFormat";
import { QuestionMedia } from "../components/QuestionMedia";
import {
  ExamSessionConfigPanel,
  getScheduleRangeError
} from "../components/ExamSessionConfigPanel";
import { formatSessionDateTimeVi } from "../../api/_examLogic.js";
import {
  resolveSubmissionCorrectCounts,
  computeScoreboardStats,
  buildScoreboardExcelRow
} from "../../api/_bulkAndScoreboardLogic.js";
import {
  GRADE_LEVELS,
  normalizeGradeLevel,
  getGradeLabel,
  SEMESTERS,
  EXAM_SEMESTER_OPTIONS,
  getSemesterLabel,
  THPT_SUBJECTS,
  getDefaultExamDuration,
  QUESTION_TYPES,
  getQuestionTypeMeta,
  GDPT_2018_PRESETS,
  sanitizeShortAnswer,
  isValidShortAnswerFormat,
  SAMPLE_THPT_2018_QUESTIONS,
  getUserAssignedSubjects
} from "../constants/thpt2018";

function useSubjectScope(me) {
  const { user } = useAuth();
  const activeUser = me || user;
  const isAdmin = Boolean(
    activeUser?.roles?.some((r) => String(r || "").toLowerCase() === "admin")
  );
  const isTeacherRole = Boolean(
    activeUser?.roles?.some((r) => String(r || "").toLowerCase() === "teacher")
  );
  const isAdminReadOnly = isAdmin && !isTeacherRole;
  const assignedSubjects = isAdmin ? null : getUserAssignedSubjects(activeUser);
  const subjectsKey = Array.isArray(assignedSubjects) ? assignedSubjects.join("|") : "ALL";
  const isUnassignedTeacher = !isAdmin && assignedSubjects.length === 0;
  const isSingleSubjectTeacher = !isAdmin && assignedSubjects.length === 1;
  const lockedSubject = isSingleSubjectTeacher ? assignedSubjects[0] : "";
  return {
    activeUser,
    isAdmin,
    isTeacherRole,
    isAdminReadOnly,
    assignedSubjects,
    subjectsKey,
    isUnassignedTeacher,
    isSingleSubjectTeacher,
    lockedSubject
  };
}

function examStructureLabel(ex) {
  const parts = [];
  if (Number(ex.mc_count) > 0) parts.push(`P.I: ${ex.mc_count}`);
  if (Number(ex.tf_count) > 0) parts.push(`P.II: ${ex.tf_count}`);
  if (Number(ex.sa_count) > 0) parts.push(`P.III: ${ex.sa_count}`);
  if (parts.length > 0) return parts.join(", ");
  if (Number(ex.total_questions) > 0) return `${ex.total_questions} câu`;
  return "Chưa có câu hỏi";
}

function extractClipboardImage(event) {
  const items = event?.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "file" && it.type && it.type.startsWith("image/")) {
      return it.getAsFile();
    }
  }
  return null;
}

function questionNeedsImage(q) {
  const note = q?.imageNote || q?.image_note;
  const img = q?.imageUrl || q?.image_url;
  const svg = q?.svgCode || q?.svg_code;
  return Boolean(note && !img && !svg);
}

function slugifyFileName(raw, fallback = "DeThi") {
  const s = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return s || fallback;
}

// --- 1. THỐNG KÊ KẾT QUẢ & CHẤM LẠI ---
export function ExamStats({ token, me, examId, onClose, readOnly = false }) {
  const [st, setSt] = useState(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [regrading, setRegrading] = useState(false);
  const [error, setError] = useState("");
  const [forbiddenMsg, setForbiddenMsg] = useState("");
  const [usersInfo, setUsersInfo] = useState({});
  const [classFilter, setClassFilter] = useState("all");
  const { toast, confirm } = useFeedback();
  const { assignedSubjects, subjectsKey, isAdminReadOnly } = useSubjectScope(me);
  const isReadOnly = Boolean(readOnly || isAdminReadOnly);

  const loadStats = async () => {
    setLoadingStats(true);
    setError("");
    setForbiddenMsg("");
    try {
      const statsData = await getExamResultsAndStats(examId, {
        allowedSubjects: assignedSubjects
      });
      const submissions = Array.isArray(statsData.submissions) ? statsData.submissions : [];
      setSt({
        exam: statsData.exam || null,
        stats: statsData.stats,
        details: submissions
      });

      // Only look up user docs for legacy submissions missing denormalized identity fields
      const missingUids = Array.from(
        new Set(
          submissions
            .filter((s) => (!s.student_name || !s.student_class) && s.user_id)
            .map((s) => s.user_id)
        )
      );

      if (missingUids.length > 0) {
        try {
          const fetchedMap = await getUsersByIds(missingUids);
          setUsersInfo(fetchedMap);
        } catch (err) {
          console.error("Lỗi tải thông tin thí sinh:", err);
        }
      } else {
        setUsersInfo({});
      }
    } catch (err) {
      if (err?.code === "FORBIDDEN_SUBJECT") {
        setForbiddenMsg(err.message);
      } else {
        setError("Không thể tải bảng điểm của đề thi này. Kiểm tra kết nối và thử lại.");
      }
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    loadStats();
  }, [examId, token, subjectsKey]);

  const handleRegrade = async () => {
    if (isReadOnly) return;
    const ok = await confirm({
      title: "Chấm lại toàn bộ bài nộp?",
      description:
        "Hệ thống sẽ chấm lại tất cả bài làm của học sinh theo đáp án mới nhất và thang điểm bậc thang GDPT 2018.",
      confirmLabel: "Chấm lại bài nộp",
      cancelLabel: "Hủy"
    });
    if (!ok) return;

    setRegrading(true);
    try {
      await regradeExamSubmissions(examId, { allowedSubjects: assignedSubjects });
      toast.success("Đã chấm lại toàn bộ bài nộp.");
      await loadStats();
    } catch (err) {
      toast.error(
        err?.code === "FORBIDDEN_SUBJECT"
          ? err.message
          : "Không thể chấm lại toàn bộ bài nộp. Kiểm tra kết nối và thử lại."
      );
    } finally {
      setRegrading(false);
    }
  };

  const details = st?.details || [];
  const fallbackQuestionCount = Number(st?.exam?.question_count) || 0;

  const resolveClassOf = (d) =>
    String(d.student_class || usersInfo[d.user_id]?.className || "").trim();

  const classOptions = Array.from(
    new Set(details.map(resolveClassOf).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, "vi"));

  const filteredDetails =
    classFilter === "all"
      ? details
      : details.filter((d) => resolveClassOf(d) === classFilter);

  const summary = computeScoreboardStats(filteredDetails);

  const handleExportExcel = () => {
    if (filteredDetails.length === 0) {
      toast.warning("Chưa có dữ liệu bảng điểm để xuất tệp Excel.");
      return;
    }
    const dataToExport = filteredDetails.map((d, index) =>
      buildScoreboardExcelRow(d, index, usersInfo[d.user_id] || {}, fallbackQuestionCount)
    );
    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    worksheet["!cols"] = [
      { wch: 6 },
      { wch: 18 },
      { wch: 24 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 13 },
      { wch: 14 },
      { wch: 20 },
      { wch: 18 },
      { wch: 11 },
      { wch: 18 }
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "BangDiem");
    const examSlug = slugifyFileName(st?.exam?.title || details[0]?.title, `De_${examId.slice(0, 6)}`);
    const classSlug = classFilter === "all" ? "TatCaLop" : slugifyFileName(classFilter, "Lop");
    XLSX.writeFile(workbook, `BangDiem_${examSlug}_${classSlug}.xlsx`);
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Bảng điểm & thống kê đề thi</h1>
          <p className="page-sub">
            {st?.exam?.title
              ? `${st.exam.title} — Theo dõi điểm thang 10 chuẩn GDPT 2018, lọc theo lớp và xuất bảng điểm Excel.`
              : "Theo dõi điểm thang 10 theo chuẩn GDPT 2018, lọc theo lớp và xuất bảng điểm Excel cho giáo vụ."}
          </p>
        </div>

        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            <ArrowLeftIcon size={16} />
            <span>Quay lại Kho đề thi</span>
          </button>
          {!isReadOnly ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleRegrade}
              disabled={regrading || Boolean(forbiddenMsg)}
            >
              <RefreshCwIcon size={16} />
              <span>{regrading ? "Đang chấm lại…" : "Chấm lại bài nộp"}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportExcel}
            disabled={filteredDetails.length === 0 || Boolean(forbiddenMsg)}
          >
            <DownloadIcon size={16} />
            <span>Xuất bảng điểm Excel</span>
          </button>
        </div>
      </div>

      {loadingStats ? (
        <TableSkeleton rows={5} cols={6} />
      ) : forbiddenMsg ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Ngoài bộ môn phụ trách"
          description={forbiddenMsg}
          action={
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Quay lại Kho đề bộ môn
            </button>
          }
        />
      ) : error ? (
        <ErrorState message={error} onRetry={loadStats} />
      ) : (
        <>
          {details.length > 0 && classOptions.length > 0 ? (
            <div className="filter-bar">
              <label className="row-wrap">
                <span className="field-label">Lọc theo lớp:</span>
                <select
                  className="field-select"
                  style={{ width: "auto" }}
                  aria-label="Lọc bảng điểm theo lớp"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                >
                  <option value="all">Tất cả lớp ({details.length})</option>
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      Lớp {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <section aria-label="Tổng hợp bảng điểm" className="stat-strip">
            <div className="stat-cell">
              <span className="stat-label">Tổng bài nộp</span>
              <strong className="stat-value">{summary.total_submissions}</strong>
              <span className="stat-note">
                {classFilter === "all" ? "Tất cả lớp" : `Lớp ${classFilter}`}
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">Điểm trung bình</span>
              <strong className="stat-value">
                {summary.total_submissions > 0 ? summary.avg_score : "—"}
              </strong>
              <span className="stat-note">Thang điểm 10</span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">Điểm cao nhất</span>
              <strong className="stat-value">
                {summary.total_submissions > 0 ? summary.max_score : "—"}
              </strong>
              <span className="stat-note">Kết quả cao nhất</span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">Điểm thấp nhất</span>
              <strong className="stat-value">
                {summary.total_submissions > 0 ? summary.min_score : "—"}
              </strong>
              <span className="stat-note">Kết quả thấp nhất</span>
            </div>
          </section>

          {details.length === 0 ? (
            <EmptyState
              icon={<BarChartIcon size={24} />}
              title="Chưa có học sinh nào nộp bài"
              description="Bảng điểm chi tiết sẽ tự động cập nhật ngay khi có học sinh hoàn thành đề thi này."
            />
          ) : filteredDetails.length === 0 ? (
            <EmptyState
              icon={<BarChartIcon size={24} />}
              title={`Chưa có bài nộp ở lớp ${classFilter}`}
              description="Chọn Tất cả lớp để xem bài nộp của các lớp khác."
              action={
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setClassFilter("all")}
                >
                  Xem tất cả lớp
                </button>
              }
            />
          ) : (
            <div className="surface-card table-wrapper">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Học sinh</th>
                    <th>Lớp</th>
                    <th className="cell-center">Đúng trọn câu</th>
                    <th className="cell-center">Điểm số</th>
                    <th className="cell-center">Vi phạm</th>
                    <th className="cell-end">Thời điểm nộp</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDetails.map((d) => {
                    const uInfo = usersInfo[d.user_id] || {};
                    const name =
                      d.student_name || uInfo.fullName || `Học sinh ${String(d.user_id || "").slice(0, 6)}`;
                    const username = d.student_username || uInfo.username || "";
                    const className = resolveClassOf(d);
                    const { correctCount, totalQuestions } = resolveSubmissionCorrectCounts(
                      d,
                      fallbackQuestionCount
                    );
                    const vCount =
                      Number(d.violation_count) ||
                      (Array.isArray(d.violations) ? d.violations.length : 0);
                    return (
                      <tr key={d.id}>
                        <td>
                          <strong>{name}</strong>
                          {username ? <div className="page-sub">{username}</div> : null}
                        </td>
                        <td>{className || "—"}</td>
                        <td className="cell-center cell-num">
                          {correctCount}/{totalQuestions}
                        </td>
                        <td className="cell-center cell-num">
                          <span className="tag tag-accent">{d.score} điểm</span>
                        </td>
                        <td className="cell-center">
                          {vCount > 0 ? (
                            <span
                              className={`tag num ${
                                d.auto_submitted_reason === "violation_limit"
                                  ? "tag-danger"
                                  : "tag-warning"
                              }`}
                            >
                              {vCount} lần
                              {d.auto_submitted_reason === "violation_limit" || d.disqualified
                                ? " (Hủy bài · 0đ)"
                                : Number(d.penalty_percent) > 0
                                ? ` (-${d.penalty_percent}%)`
                                : vCount === 1
                                ? " (-25%)"
                                : vCount === 2
                                ? " (-50%)"
                                : ""}
                            </span>
                          ) : (
                            <span className="page-sub num">0</span>
                          )}
                        </td>
                        <td className="cell-end cell-num">
                          {new Date(d.created_at).toLocaleString("vi-VN")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// --- 2. CHỈNH SỬA / XEM CHI TIẾT CÂU HỎI TRONG ĐỀ (3 DẠNG GDPT 2018) ---
export function ExamQuestionEditor({ token, me, examId, onClose, readOnly = false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [forbiddenMsg, setForbiddenMsg] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [activePasteQId, setActivePasteQId] = useState(null);
  const [onlyMissingImg, setOnlyMissingImg] = useState(false);
  const [openPassageIds, setOpenPassageIds] = useState({});
  const [sessionForm, setSessionForm] = useState({
    exam_mode: "practice",
    target_classes: [],
    start_at: null,
    end_at: null,
    max_attempts: 0,
    access_code: "",
    has_access_code: false,
    show_answers_mode: "immediately",
    anti_cheat_enabled: false,
    max_violations: 3
  });
  const [savingSession, setSavingSession] = useState(false);
  const { toast } = useFeedback();
  const { assignedSubjects, subjectsKey, isAdminReadOnly } = useSubjectScope(me);
  const isReadOnly = Boolean(readOnly || isAdminReadOnly);

  const fetchFullExam = () => {
    setError("");
    setForbiddenMsg("");
    getExamWithAnswers(examId, { allowedSubjects: assignedSubjects })
      .then(async (r) => {
        const secret = await getExamSessionSecret(examId).catch(() => ({ access_code: "" }));
        setData(r);
        const ex = r?.exam || {};
        setSessionForm({
          exam_mode: ex.exam_mode === "official" ? "official" : "practice",
          target_classes: Array.isArray(ex.target_classes) ? ex.target_classes : [],
          start_at: ex.start_at || null,
          end_at: ex.end_at || null,
          max_attempts: Number(ex.max_attempts) || 0,
          access_code: secret?.access_code || "",
          has_access_code: Boolean(ex.has_access_code || secret?.access_code),
          show_answers_mode: ex.show_answers_mode || "immediately",
          anti_cheat_enabled: Boolean(ex.anti_cheat_enabled),
          max_violations: Number(ex.max_violations) || 3
        });
      })
      .catch((err) => {
        if (err?.code === "FORBIDDEN_SUBJECT") {
          setForbiddenMsg(err.message);
        } else {
          setError("Không thể tải danh sách câu hỏi của đề thi. Kiểm tra kết nối và thử lại.");
        }
      });
  };

  const handleSaveSessionSettings = async () => {
    if (isReadOnly) return;
    const rangeErr = getScheduleRangeError(sessionForm.start_at, sessionForm.end_at);
    if (rangeErr) {
      toast.error(rangeErr);
      return;
    }
    setSavingSession(true);
    try {
      const updated = await updateExamSessionSettings(examId, sessionForm);
      setData((prev) =>
        prev
          ? {
              ...prev,
              exam: {
                ...prev.exam,
                ...updated
              }
            }
          : prev
      );
      markSaved();
      toast.success("Đã lưu cấu hình ca thi.");
    } catch (err) {
      toast.error(err?.message || "Không thể lưu cấu hình ca thi. Kiểm tra kết nối và thử lại.");
    } finally {
      setSavingSession(false);
    }
  };

  useEffect(() => {
    fetchFullExam();
  }, [examId, subjectsKey]);

  const markSaved = () => {
    const now = new Date();
    setSaveNotice(
      `Đã lưu tự động lúc ${String(now.getHours()).padStart(2, "0")}:${String(
        now.getMinutes()
      ).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`
    );
  };

  const handleUpdateQuestionText = async (qId, text) => {
    if (isReadOnly) return;
    try {
      await updateExamQuestionField(examId, qId, { text });
      markSaved();
    } catch {
      toast.error("Không thể lưu nội dung câu hỏi.");
    }
  };

  const handleUpdateOptionText = async (qId, optId, text) => {
    if (isReadOnly) return;
    try {
      await updateExamOptionText(examId, qId, optId, text);
      markSaved();
    } catch {
      toast.error("Không thể lưu nội dung phương án.");
    }
  };

  const handleUpdateExplanation = async (qId, explanation) => {
    if (isReadOnly) return;
    try {
      await updateExamQuestionField(examId, qId, { explanation });
      markSaved();
    } catch {
      toast.error("Không thể lưu lời giải chi tiết.");
    }
  };

  const handleUpdatePassage = async (qId, oldPassage, newPassage) => {
    if (isReadOnly) return;
    const cleaned = (newPassage || "").trim() || null;
    if (!cleaned) {
      setOpenPassageIds((prev) => {
        if (!prev[qId]) return prev;
        const next = { ...prev };
        delete next[qId];
        return next;
      });
    }
    if (cleaned === (oldPassage || null)) return;
    try {
      const targetIds = oldPassage
        ? (data?.questions || []).filter((item) => item.passage === oldPassage).map((item) => item.id)
        : [qId];
      const uniqueIds = targetIds.length > 0 ? targetIds : [qId];
      await Promise.all(
        uniqueIds.map((id) => updateExamQuestionField(examId, id, { passage: cleaned }))
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              questions: prev.questions.map((item) =>
                uniqueIds.includes(item.id) ? { ...item, passage: cleaned } : item
              )
            }
          : prev
      );
      markSaved();
    } catch {
      toast.error("Không thể lưu đoạn văn đọc hiểu.");
    }
  };

  const handleUpdateImage = async (qId, file, fromClipboard = false) => {
    if (isReadOnly) return;
    try {
      setLoading(true);
      await uploadQuestionImageToStorage(examId, qId, file);
      markSaved();
      toast.success("Đã đính kèm hình minh họa.");
      fetchFullExam();
    } catch (err) {
      toast.error(err?.message || "Không thể đính kèm hình minh họa. Kiểm tra kết nối và thử lại.");
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveImage = async (qId) => {
    if (isReadOnly) return;
    setLoading(true);
    try {
      await removeQuestionMediaFromFirestore(examId, qId);
      markSaved();
      toast.info("Đã xóa hình vẽ khỏi câu hỏi.");
      fetchFullExam();
    } catch {
      toast.error("Không thể xóa hình vẽ.");
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateAntiCheat = async (enabled, maxVal) => {
    if (isReadOnly) return;
    const safeMax = Math.max(1, Math.min(20, Number(maxVal) || 3));
    setLoading(true);
    try {
      const updated = await updateExamAntiCheat(examId, Boolean(enabled), safeMax);
      setData((prev) =>
        prev
          ? {
              ...prev,
              exam: {
                ...prev.exam,
                anti_cheat_enabled: updated.anti_cheat_enabled,
                max_violations: updated.max_violations
              }
            }
          : prev
      );
      markSaved();
      toast.success(
        enabled
          ? `Đã bật chống gian lận (tối đa ${safeMax} lần vi phạm).`
          : "Đã tắt chế độ chống gian lận cho đề thi này."
      );
    } catch (err) {
      toast.error(err?.message || "Không thể cập nhật cài đặt chống gian lận.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isReadOnly || !activePasteQId) return undefined;
    const onWindowPaste = (e) => {
      const imgFile = extractClipboardImage(e);
      if (!imgFile) return;
      e.preventDefault();
      handleUpdateImage(activePasteQId, imgFile, true);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [isReadOnly, activePasteQId, token, examId]);

  const updateCorrectAnswer = async (qId, optId) => {
    if (isReadOnly) return;
    setLoading(true);
    try {
      await setExamCorrectOption(examId, qId, optId);
      markSaved();
      fetchFullExam();
    } catch {
      toast.error("Không thể cập nhật đáp án đúng.");
    } finally {
      setLoading(false);
    }
  };

  const updateTrueFalseOption = async (qId, optId, isCorrect) => {
    if (isReadOnly) return;
    setLoading(true);
    try {
      await setExamTrueFalseOption(examId, qId, optId, isCorrect);
      markSaved();
      fetchFullExam();
    } catch {
      toast.error("Không thể cập nhật đáp án Đúng/Sai.");
    } finally {
      setLoading(false);
    }
  };

  const updateShortAnswer = async (qId, rawValue) => {
    if (isReadOnly) return;
    const clean = sanitizeShortAnswer(rawValue);
    if (!isValidShortAnswerFormat(clean)) {
      toast.warning("Nhập đáp số Phần III là số hợp lệ, tối đa 4 ký tự (ví dụ: -2,5).");
      return;
    }
    setLoading(true);
    try {
      await updateExamQuestionField(examId, qId, { short_answer: clean });
      markSaved();
      fetchFullExam();
    } catch {
      toast.error("Không thể lưu đáp số trả lời ngắn.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>
            {isReadOnly ? "Xem chi tiết đề: " : "Chỉnh sửa đề: "}
            {data?.exam?.title || "Đang tải…"}
          </h1>
          <p className="page-sub">
            {isReadOnly
              ? "Chế độ chỉ xem dành cho Quản trị viên. Bạn có thể kiểm tra cấu trúc đề, cài đặt ca thi và đáp án nhưng không thể chỉnh sửa."
              : "Chỉnh sửa câu hỏi cả 3 phần. Mọi thay đổi đáp án sẽ tự động lưu và chấm lại bài đã nộp."}
          </p>
        </div>

        <div className="page-actions">
          {isReadOnly ? <span className="tag">Chế độ chỉ xem</span> : null}
          {!isReadOnly && saveNotice ? <span className="tag tag-success">{saveNotice}</span> : null}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            <ArrowLeftIcon size={16} />
            <span>Quay lại Kho đề thi</span>
          </button>
        </div>
      </div>

      {forbiddenMsg ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Ngoài bộ môn phụ trách"
          description={forbiddenMsg}
          action={
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Quay lại Kho đề bộ môn
            </button>
          }
        />
      ) : error ? (
        <ErrorState message={error} onRetry={fetchFullExam} />
      ) : !data ? (
        <TableSkeleton rows={4} cols={2} />
      ) : isReadOnly ? (
        <div className="stack-md">
          <section className="surface-card stack-sm" aria-label="Thông tin chung và cấu hình ca thi">
            <div className="row-wrap">
              <span className="tag tag-accent">{getGradeLabel(data.exam.grade_level)}</span>
              {data.exam.semester ? (
                <span className="tag">{getSemesterLabel(data.exam.semester, { short: true })}</span>
              ) : null}
              <span className="tag">{data.exam.subject || "Toán"}</span>
              <span className="tag num">{data.exam.duration} phút</span>
              <span className="tag num">{examStructureLabel(data.exam)}</span>
              <span className={`tag ${data.exam.anti_cheat_enabled ? "tag-warning" : ""}`}>
                {data.exam.anti_cheat_enabled
                  ? `Chống gian lận (tối đa ${data.exam.max_violations || 3} lần)`
                  : "Không bật chống gian lận"}
              </span>
              <span className={`tag ${data.exam.exam_mode === "official" ? "tag-accent" : ""}`}>
                {data.exam.exam_mode === "official" ? "Kiểm tra lấy điểm" : "Luyện tập tự do"}
              </span>
              {Array.isArray(data.exam.target_classes) && data.exam.target_classes.length > 0 ? (
                <span className="tag">Lớp: {data.exam.target_classes.join(", ")}</span>
              ) : null}
              {data.exam.start_at || data.exam.end_at ? (
                <span className="tag num">
                  {data.exam.start_at ? formatSessionDateTimeVi(data.exam.start_at) : "Mở ngay"} –{" "}
                  {data.exam.end_at ? formatSessionDateTimeVi(data.exam.end_at) : "Không đóng"}
                </span>
              ) : null}
              {Number(data.exam.max_attempts) > 0 ? (
                <span className="tag num">Tối đa {data.exam.max_attempts} lượt</span>
              ) : null}
              {data.exam.has_access_code ? (
                <span className="tag tag-warning">Có mã PIN phòng thi</span>
              ) : null}
              <span className="tag">
                {data.exam.show_answers_mode === "after_close"
                  ? "Mở đáp án sau giờ đóng"
                  : data.exam.show_answers_mode === "score_only"
                  ? "Chỉ công bố điểm"
                  : "Xem đáp án ngay sau khi nộp"}
              </span>
            </div>
          </section>

          {(data.questions || []).map((q, i) => {
            const typeMeta = getQuestionTypeMeta(q.question_type);
            const hasPassage = Boolean(q.passage && String(q.passage).trim());
            const isSharedPassageWithPrev =
              hasPassage && i > 0 && data.questions[i - 1]?.passage === q.passage;
            return (
              <section key={q.id} className="surface-card stack-sm">
                <div className="row-wrap">
                  <span className="question-number">Câu {i + 1}</span>
                  <span className="tag tag-accent">
                    {typeMeta.partLabel}: {typeMeta.shortLabel}
                  </span>
                  {hasPassage ? (
                    <span className="tag">
                      {isSharedPassageWithPrev
                        ? "Dùng chung đoạn văn phía trên"
                        : "Có đoạn văn đọc hiểu"}
                    </span>
                  ) : null}
                </div>

                {hasPassage && !isSharedPassageWithPrev ? (
                  <div className="well stack-xs">
                    <span className="field-label">Đoạn văn / Ngữ liệu đọc hiểu</span>
                    <div style={{ whiteSpace: "pre-wrap" }}>
                      <MathText text={q.passage} />
                    </div>
                  </div>
                ) : null}

                <div className="question-prompt">
                  <MathText text={q.text} />
                </div>

                <QuestionMedia question={q} alt={`Hình minh họa Câu ${i + 1}`} />

                {q.question_type === "short_answer" ? (
                  <div className="row-wrap">
                    <span className="page-sub">Đáp số đúng:</span>
                    <span className="tag tag-success num">{q.short_answer || "—"}</span>
                  </div>
                ) : q.question_type === "true_false" ? (
                  <div className="stack-sm">
                    {(q.options || []).map((opt) => (
                      <div key={opt.id || opt.code} className="auth-row">
                        <span className="page-sub">
                          <strong>{opt.code})</strong> <MathText text={opt.text} />
                        </span>
                        <span className={`tag ${opt.is_correct ? "tag-success" : "tag-danger"}`}>
                          {opt.is_correct ? "Đúng" : "Sai"}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="split-equal">
                    {(q.options || []).map((opt) => (
                      <div
                        key={opt.id || opt.code}
                        className={`row-wrap ${opt.is_correct ? "tag tag-success" : "page-sub"}`}
                      >
                        {opt.is_correct ? <CheckCircleIcon size={14} /> : null}
                        <span>
                          <strong>{opt.code}.</strong> <MathText text={opt.text} />
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {q.explanation ? (
                  <div className="math-preview-box">
                    <span className="page-sub">Lời giải chi tiết:</span>
                    <MathText text={q.explanation} />
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="stack-md">
          <section className="surface-card anti-cheat-bar" aria-label="Cài đặt chống gian lận">
            <div className="stack-sm">
              <div className="row-wrap">
                <ShieldIcon size={16} />
                <strong>Chế độ giám sát chống gian lận</strong>
                <span className={`tag ${data.exam.anti_cheat_enabled ? "tag-warning" : ""}`}>
                  {data.exam.anti_cheat_enabled ? "Đang bật" : "Đang tắt"}
                </span>
              </div>
              <span className="page-sub">
                Giám sát chuyển tab, thoát toàn màn hình, copy/paste, chuột phải và mở DevTools; tự động thu bài khi vượt giới hạn.
              </span>
            </div>
            <div className="row-wrap">
              <label className="anti-cheat-toggle">
                <input
                  type="checkbox"
                  checked={Boolean(data.exam.anti_cheat_enabled)}
                  disabled={loading}
                  onChange={(e) =>
                    handleUpdateAntiCheat(e.target.checked, data.exam.max_violations || 3)
                  }
                />
                <span>Bật chống gian lận</span>
              </label>
              <label className="row-wrap">
                <span className="field-label">Vi phạm tối đa:</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="field-input num"
                  style={{ width: "76px" }}
                  defaultValue={data.exam.max_violations || 3}
                  disabled={loading}
                  onBlur={(e) =>
                    handleUpdateAntiCheat(Boolean(data.exam.anti_cheat_enabled), e.target.value)
                  }
                />
              </label>
            </div>
          </section>

          <section className="surface-card stack-md" aria-label="Cấu hình ca thi và phân lớp">
            <ExamSessionConfigPanel
              idPrefix="edit-session"
              value={sessionForm}
              onChange={(next) => setSessionForm(next)}
              disabled={savingSession || loading}
            />
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingSession || loading || Boolean(getScheduleRangeError(sessionForm.start_at, sessionForm.end_at))}
                onClick={handleSaveSessionSettings}
              >
                <SaveIcon size={16} />
                <span>{savingSession ? "Đang lưu…" : "Lưu cấu hình ca thi"}</span>
              </button>
            </div>
          </section>
          {(() => {
            const missingCount = data.questions.filter(questionNeedsImage).length;
            if (missingCount === 0) return null;
            return (
              <div className="well row-wrap">
                <span className="tag tag-warning">Cần bổ sung hình: {missingCount} câu</span>
                <div className="segmented" role="group" aria-label="Lọc câu hỏi theo trạng thái hình">
                  <button
                    type="button"
                    className={`seg-btn ${!onlyMissingImg ? "is-active" : ""}`}
                    onClick={() => setOnlyMissingImg(false)}
                  >
                    Tất cả ({data.questions.length})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${onlyMissingImg ? "is-active" : ""}`}
                    onClick={() => setOnlyMissingImg(true)}
                  >
                    Cần bổ sung hình ({missingCount})
                  </button>
                </div>
                <span className="page-sub">
                  Bấm vào câu hỏi rồi nhấn Ctrl + V để dán ảnh trực tiếp từ clipboard.
                </span>
              </div>
            );
          })()}
          {data.questions.map((q, i) => {
            const needsImg = questionNeedsImage(q);
            if (onlyMissingImg && !needsImg) return null;
            const typeMeta = getQuestionTypeMeta(q.question_type);
            const hasMedia = Boolean(q.imageUrl || q.image_url || q.svgCode || q.svg_code);
            const isPasteActive = activePasteQId === q.id;
            const noteText = q.imageNote || q.image_note || "";
            const hasPassage = Boolean(q.passage && String(q.passage).trim());
            const isSharedPassageWithPrev =
              hasPassage && i > 0 && data.questions[i - 1]?.passage === q.passage;
            return (
              <section
                key={q.id}
                className="surface-card stack-sm"
                onClick={() => setActivePasteQId(q.id)}
              >
                <div className="row-wrap">
                  <span className="question-number">Câu {i + 1}</span>
                  <span className="tag tag-accent">{typeMeta.partLabel}: {typeMeta.shortLabel}</span>
                  {hasPassage ? (
                    <span className="tag">
                      {isSharedPassageWithPrev ? "Dùng chung đoạn văn phía trên" : "Có đoạn văn đọc hiểu"}
                    </span>
                  ) : !openPassageIds[q.id] ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenPassageIds((prev) => ({ ...prev, [q.id]: true }));
                      }}
                    >
                      + Thêm đoạn văn đọc hiểu
                    </button>
                  ) : null}
                  {needsImg ? <span className="tag tag-warning">Cần bổ sung hình</span> : null}
                  {q.svgCode && !(q.imageUrl || q.image_url) ? (
                    <span className="tag">SVG tự động</span>
                  ) : null}
                </div>
                {(hasPassage && !isSharedPassageWithPrev) || openPassageIds[q.id] ? (
                  <div className="field">
                    <div className="auth-row">
                      <label className="field-label" htmlFor={`edit-passage-${q.id}`}>
                        Đoạn văn / Ngữ liệu đọc hiểu (lưu khi rời ô)
                      </label>
                      <div className="row-wrap">
                        <RichTextToolbar
                          targetId={`edit-passage-${q.id}`}
                          ariaLabel="Định dạng chữ đoạn văn"
                        />
                        {!hasPassage ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenPassageIds((prev) => {
                                const next = { ...prev };
                                delete next[q.id];
                                return next;
                              });
                            }}
                          >
                            Ẩn
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <textarea
                      id={`edit-passage-${q.id}`}
                      className="field-textarea passage-textarea"
                      rows={6}
                      placeholder="Ví dụ: Đọc đoạn thông tin sau và trả lời các câu hỏi từ câu 1 đến câu 4…"
                      defaultValue={q.passage || ""}
                      onBlur={(e) => handleUpdatePassage(q.id, q.passage, e.target.value)}
                    />
                    {hasRichFormatting(q.passage) ? (
                      <div className="math-preview-box">
                        <span className="page-sub">Xem trước đoạn văn:</span>
                        <MathText text={q.passage} />
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <div className="field">
                  <div className="auth-row">
                    <label className="field-label" htmlFor={`edit-q-${q.id}`}>
                      Nội dung câu {i + 1}
                    </label>
                    <RichTextToolbar
                      targetId={`edit-q-${q.id}`}
                      ariaLabel={`Định dạng chữ câu ${i + 1}`}
                    />
                  </div>
                  <textarea
                    id={`edit-q-${q.id}`}
                    className="field-textarea"
                    defaultValue={q.text}
                    onBlur={(e) => handleUpdateQuestionText(q.id, e.target.value)}
                  />
                  {hasRichFormatting(q.text) ? (
                    <div className="math-preview-box">
                      <span className="page-sub">Xem trước nội dung:</span>
                      <MathText text={q.text} />
                    </div>
                  ) : null}
                </div>

                <div
                  className={`question-image-editor ${isPasteActive ? "is-paste-active" : ""}`}
                  tabIndex={0}
                  onFocus={() => setActivePasteQId(q.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActivePasteQId(q.id);
                  }}
                >
                  <div className="question-image-actions">
                    <span className="field-label">
                      Hình vẽ / ảnh minh họa
                      {isPasteActive ? " (Đang chọn: nhấn Ctrl + V để dán ảnh)" : ""}
                    </span>
                    <div className="row-wrap">
                      <label className="btn btn-secondary btn-sm">
                        <UploadIcon size={15} />
                        <span>{hasMedia ? "Thay hình vẽ" : "Chèn hình vẽ"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                          hidden
                          disabled={loading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) handleUpdateImage(q.id, f, false);
                          }}
                        />
                      </label>
                      {hasMedia ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={loading}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveImage(q.id);
                          }}
                        >
                          <TrashIcon size={15} />
                          <span>Xóa hình</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {noteText ? (
                    <div className="image-note-hint">
                      <strong>Ghi chú hình từ PDF (chỉ Admin/GV thấy):</strong> {noteText}
                    </div>
                  ) : null}
                  {hasMedia ? (
                    <QuestionMedia question={q} alt={`Hình minh họa Câu ${i + 1}`} />
                  ) : (
                    <span className="page-sub">
                      Chưa có hình minh họa. Bấm vào khung này và nhấn Ctrl + V để dán ảnh chụp màn hình, hoặc chọn tệp PNG/JPG/WEBP/SVG (tối đa 2MB).
                    </span>
                  )}
                </div>

                {q.question_type === "short_answer" ? (
                  <div className="sa-sheet">
                    <div className="sa-input-wrap">
                      <label className="field-label" htmlFor={`edit-sa-${q.id}`}>
                        Đáp số chuẩn (tối đa 4 ký tự, lưu khi rời ô)
                      </label>
                      <input
                        id={`edit-sa-${q.id}`}
                        type="text"
                        inputMode="decimal"
                        maxLength={4}
                        className="field-input num"
                        defaultValue={q.short_answer || ""}
                        disabled={loading}
                        onBlur={(e) => updateShortAnswer(q.id, e.target.value)}
                      />
                    </div>
                  </div>
                ) : q.question_type === "true_false" ? (
                  <div className="tf-list">
                    {(q.options || []).map((opt) => (
                      <div key={opt.id} className="tf-row">
                        <div className="tf-statement">
                          <span className="option-keycap">{opt.code}</span>
                          <input
                            type="text"
                            className="field-input"
                            aria-label={`Nội dung ý ${opt.code}`}
                            defaultValue={opt.text}
                            onBlur={(e) => handleUpdateOptionText(q.id, opt.id, e.target.value)}
                          />
                        </div>
                        <div className="tf-controls">
                          <button
                            type="button"
                            className={`tf-choice ${opt.is_correct ? "is-true-selected" : ""}`}
                            disabled={loading}
                            onClick={() => updateTrueFalseOption(q.id, opt.id, true)}
                          >
                            Đúng
                          </button>
                          <button
                            type="button"
                            className={`tf-choice ${!opt.is_correct ? "is-false-selected" : ""}`}
                            disabled={loading}
                            onClick={() => updateTrueFalseOption(q.id, opt.id, false)}
                          >
                            Sai
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="split-equal">
                    {(q.options || []).map((opt) => (
                      <div
                        key={opt.id}
                        className={`option-row option-review ${opt.is_correct ? "is-correct" : ""}`}
                      >
                        <input
                          type="radio"
                          name={`correct-q-${q.id}`}
                          checked={!!opt.is_correct}
                          onChange={() => updateCorrectAnswer(q.id, opt.id)}
                          disabled={loading}
                          aria-label={`Đặt phương án ${opt.code} làm đáp án đúng`}
                        />
                        <span className="option-keycap">{opt.code}</span>
                        <input
                          type="text"
                          className="field-input"
                          aria-label={`Nội dung phương án ${opt.code}`}
                          defaultValue={opt.text}
                          onBlur={(e) => handleUpdateOptionText(q.id, opt.id, e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="field">
                  <label className="field-label" htmlFor={`edit-exp-${q.id}`}>
                    Lời giải chi tiết (hiển thị khi học sinh xem lại bài, hỗ trợ LaTeX)
                  </label>
                  <textarea
                    id={`edit-exp-${q.id}`}
                    className="field-textarea"
                    defaultValue={q.explanation || ""}
                    placeholder="Ví dụ: Đạo hàm y' = 3x^2 - 3 = 0 ⇔ x = ±1."
                    onBlur={(e) => handleUpdateExplanation(q.id, e.target.value)}
                  />
                  {q.explanation ? (
                    <div className="math-preview-box">
                      <span className="page-sub">Xem trước lời giải:</span>
                      <MathText text={q.explanation} />
                    </div>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- 3. QUẢN LÝ KHO ĐỀ BỘ MÔN ---
export function ExamManager({
  token,
  me,
  onExamsChanged,
  onOpenStats,
  onOpenEdit,
  onOpenView,
  readOnly = false
}) {
  const [exams, setExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [view, setView] = useState("list");
  const [id, setId] = useState(null);
  const { toast, confirm } = useFeedback();
  const { isAdmin, assignedSubjects, subjectsKey, isUnassignedTeacher, isAdminReadOnly } =
    useSubjectScope(me);
  const isReadOnly = Boolean(readOnly || isAdminReadOnly);

  const load = () => {
    if (isUnassignedTeacher) {
      setExams([]);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    listExams({ allowedSubjects: assignedSubjects })
      .then((list) => setExams(Array.isArray(list) ? list : []))
      .catch(() => setError("Không thể tải danh sách Kho đề thi. Kiểm tra kết nối và thử lại."))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [token, subjectsKey]);

  const handleDeleteExam = async (exam) => {
    if (isReadOnly) return;
    const ok = await confirm({
      title: "Xóa đề thi khỏi Kho đề thi?",
      description: `Đề thi "${exam.title}" và toàn bộ câu hỏi trong đề này sẽ bị xóa vĩnh viễn.`,
      confirmLabel: "Xóa đề thi",
      cancelLabel: "Hủy",
      variant: "danger"
    });
    if (!ok) return;

    try {
      await deleteExam(exam.id);
      toast.success("Đã xóa đề thi.");
      load();
      if (onExamsChanged) onExamsChanged();
    } catch {
      toast.error("Không thể xóa đề thi này.");
    }
  };

  if (view === "stats") {
    return (
      <ExamStats
        token={token}
        me={me}
        examId={id}
        readOnly={isReadOnly}
        onClose={() => setView("list")}
      />
    );
  }
  if (view === "edit") {
    return (
      <ExamQuestionEditor
        token={token}
        me={me}
        examId={id}
        readOnly={isReadOnly}
        onClose={() => setView("list")}
      />
    );
  }

  if (isUnassignedTeacher) {
    return (
      <div className="stack-lg">
        <div className="page-head">
          <div className="page-head-copy">
            <h1>Kho đề thi bộ môn THPT</h1>
            <p className="page-sub">
              Quản lý đề kiểm tra theo khối lớp 10, 11, 12 và học kỳ 1, học kỳ 2, xem bảng điểm hoặc điều chỉnh đáp án.
            </p>
          </div>
        </div>
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Tài khoản chưa được phân công bộ môn"
          description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi soạn câu hỏi hoặc phát hành đề thi."
        />
      </div>
    );
  }

  const filtered = exams.filter((ex) => {
    if (gradeFilter !== "all" && normalizeGradeLevel(ex.grade_level) !== gradeFilter) return false;
    const kw = search.trim().toLowerCase();
    if (!kw) return true;
    return (
      (ex.title && ex.title.toLowerCase().includes(kw)) ||
      (ex.subject && ex.subject.toLowerCase().includes(kw))
    );
  });

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>{isAdmin ? "Kho đề thi toàn trường" : "Kho đề thi bộ môn THPT"}</h1>
          <p className="page-sub">
            {isReadOnly
              ? "Xem danh sách đề thi các bộ môn toàn trường, kiểm tra cấu trúc đề và tra cứu bảng điểm (chế độ chỉ xem)."
              : isAdmin
              ? "Kiểm duyệt đề thi các bộ môn, dán ảnh Ctrl + V, cấu hình chống gian lận và tra cứu bảng điểm."
              : "Quản lý đề kiểm tra theo khối lớp 10, 11, 12 và học kỳ 1, học kỳ 2, xem bảng điểm hoặc điều chỉnh đáp án."}
          </p>
        </div>

        <div className="page-actions">
          {isReadOnly ? <span className="tag">Chế độ chỉ xem</span> : null}
          {!isAdmin && assignedSubjects?.length > 0 ? (
            <span className="tag tag-accent">
              Bộ môn phụ trách: {assignedSubjects.join(", ")}
            </span>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={load}>
            <RefreshCwIcon size={16} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="field-control filter-bar-search">
          <span className="field-leading-icon">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            aria-label="Tìm đề thi trong kho"
            placeholder="Lọc theo tên đề thi hoặc môn học…"
            className="field-input has-leading-icon"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="segmented" role="group" aria-label="Lọc theo khối lớp">
          <button
            type="button"
            className={`seg-btn ${gradeFilter === "all" ? "is-active" : ""}`}
            onClick={() => setGradeFilter("all")}
          >
            Tất cả khối
          </button>
          {GRADE_LEVELS.map((g) => (
            <button
              key={g.value}
              type="button"
              className={`seg-btn ${gradeFilter === g.value ? "is-active" : ""}`}
              onClick={() => setGradeFilter(g.value)}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<FolderIcon size={24} />}
          title="Chưa có đề thi phù hợp"
          description="Kho đề đang trống hoặc không có đề khớp với bộ lọc khối và từ khóa."
        />
      ) : (
        <div className="surface-card table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tên đề thi</th>
                <th>Khối & Môn</th>
                <th>Cấu trúc 2018</th>
                <th>Thời gian</th>
                <th className="cell-end">Hành động</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ex) => (
                <tr key={ex.id}>
                  <td>
                    <strong>{ex.title}</strong>
                    {(() => {
                      const badges = [];
                      if (ex.exam_mode === "official") {
                        badges.push({ key: "mode", cls: "tag-accent", text: "Kiểm tra lấy điểm" });
                      }
                      if (Array.isArray(ex.target_classes) && ex.target_classes.length > 0) {
                        const shown = ex.target_classes.slice(0, 3).join(", ");
                        const extra = ex.target_classes.length > 3 ? ` +${ex.target_classes.length - 3}` : "";
                        badges.push({ key: "cls", cls: "", text: `Lớp: ${shown}${extra}` });
                      }
                      if (ex.start_at || ex.end_at) {
                        const startTxt = ex.start_at ? formatSessionDateTimeVi(ex.start_at) : "Mở ngay";
                        const endTxt = ex.end_at ? formatSessionDateTimeVi(ex.end_at) : "Không đóng";
                        badges.push({ key: "time", cls: "num", text: `${startTxt} – ${endTxt}` });
                      }
                      if (ex.has_access_code) {
                        badges.push({ key: "pin", cls: "tag-warning", text: "Mã PIN phòng thi" });
                      }
                      if (Number(ex.max_attempts) > 0) {
                        badges.push({ key: "att", cls: "num", text: `Tối đa ${ex.max_attempts} lượt` });
                      }
                      if (ex.show_answers_mode === "after_close") {
                        badges.push({ key: "ans", cls: "", text: "Mở đáp án sau giờ đóng" });
                      } else if (ex.show_answers_mode === "score_only") {
                        badges.push({ key: "ans", cls: "", text: "Chỉ công bố điểm" });
                      }
                      if (badges.length === 0) return null;
                      return (
                        <div className="row-wrap" style={{ marginTop: "6px" }}>
                          {badges.map((b) => (
                            <span key={b.key} className={`tag ${b.cls}`}>
                              {b.text}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                  </td>
                  <td>
                    <div className="row-wrap">
                      <span className="tag tag-accent">{getGradeLabel(ex.grade_level)}</span>
                      {ex.semester ? (
                        <span className="tag">{getSemesterLabel(ex.semester, { short: true })}</span>
                      ) : null}
                      <span className="tag">{ex.subject || "Toán"}</span>
                      {ex.anti_cheat_enabled ? (
                        <span className="tag tag-warning num">
                          Giám sát ({ex.max_violations || 3} lần)
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="cell-num">{examStructureLabel(ex)}</td>
                  <td className="cell-num">
                    <span className="row-wrap">
                      <ClockIcon size={14} />
                      <span>{ex.duration} phút</span>
                    </span>
                  </td>
                  <td className="cell-end">
                    <div className="cell-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          onOpenStats ? onOpenStats(ex.id) : (setId(ex.id), setView("stats"))
                        }
                      >
                        <BarChartIcon size={14} />
                        <span>Bảng điểm</span>
                      </button>

                      {isReadOnly ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            onOpenView ? onOpenView(ex.id) : (setId(ex.id), setView("edit"))
                          }
                        >
                          <EyeIcon size={14} />
                          <span>Xem đề thi</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              onOpenEdit ? onOpenEdit(ex.id) : (setId(ex.id), setView("edit"))
                            }
                          >
                            <EditIcon size={14} />
                            <span>Sửa & cài đặt</span>
                          </button>

                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteExam(ex)}
                          >
                            <TrashIcon size={14} />
                            <span>Xóa</span>
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// --- 4. RA ĐỀ THI CHUẨN MA TRẬN GDPT 2018 ---
export function TeacherPanel({ token, me, refresh }) {
  const {
    activeUser,
    isAdmin,
    assignedSubjects,
    subjectsKey,
    isUnassignedTeacher,
    isSingleSubjectTeacher,
    lockedSubject
  } = useSubjectScope(me);
  const initialSubject = lockedSubject || (!isAdmin && Array.isArray(assignedSubjects) && assignedSubjects[0]) || "";
  const [form, setForm] = useState({
    title: "",
    subject: initialSubject,
    grade_level: "12",
    semester: "1",
    duration: getDefaultExamDuration(initialSubject),
    anti_cheat_enabled: false,
    max_violations: 3,
    exam_mode: "practice",
    target_classes: [],
    start_at: null,
    end_at: null,
    max_attempts: 0,
    access_code: "",
    has_access_code: false,
    show_answers_mode: "immediately"
  });
  const durationTouchedRef = useRef(false);
  const [subjects, setSubjects] = useState([]);
  const [bank, setBank] = useState([]);
  const [loadingBank, setLoadingBank] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState([]);
  const [rand, setRand] = useState(12);
  const [randTf, setRandTf] = useState(4);
  const [randSa, setRandSa] = useState(6);
  const [typeFilter, setTypeFilter] = useState("all");
  const [bankFilter, setBankFilter] = useState("");
  const [sourceMode, setSourceMode] = useState("file");
  const [importedQuestions, setImportedQuestions] = useState([]);
  const [importedFileName, setImportedFileName] = useState("");
  const [importedSourceFile, setImportedSourceFile] = useState(null);
  const [importedComplexMathPdf, setImportedComplexMathPdf] = useState(false);
  const [importedPartialNotice, setImportedPartialNotice] = useState(null);
  const [savingStatusText, setSavingStatusText] = useState("");
  const [parsingMode, setParsingMode] = useState(null);
  const [aiProgress, setAiProgress] = useState(null);
  const examAiAbortRef = useRef(null);
  const examCancelModeRef = useRef("keep");
  const [scannedPdfFile, setScannedPdfFile] = useState(null);
  const [alsoSaveToBank, setAlsoSaveToBank] = useState(true);
  const [fieldErrors, setFieldErrors] = useState({ title: "", subject: "" });
  const [focusMissingSignal, setFocusMissingSignal] = useState(0);
  const [importValidationNotice, setImportValidationNotice] = useState("");
  const [subjectGuardError, setSubjectGuardError] = useState("");
  const [detectedSubjectBadge, setDetectedSubjectBadge] = useState("");
  const { toast } = useFeedback();

  const resolveDurationForSubject = (prev, nextSubject) => {
    if (!durationTouchedRef.current || Number(prev.duration) === getDefaultExamDuration(prev.subject)) {
      return getDefaultExamDuration(nextSubject);
    }
    return prev.duration;
  };

  const subjectOptions = isAdmin
    ? Array.from(new Set([...THPT_SUBJECTS, ...subjects]))
    : assignedSubjects || [];

  useEffect(() => {
    if (isUnassignedTeacher) {
      setSubjects([]);
      return;
    }
    listBankSubjects({ allowedSubjects: assignedSubjects })
      .then((list) => setSubjects(Array.isArray(list) ? list : []))
      .catch(() => console.error("Không tải được danh sách môn học"));
  }, [token, subjectsKey]);

  useEffect(() => {
    if (isAdmin) return;
    if (lockedSubject) {
      setForm((prev) =>
        prev.subject === lockedSubject
          ? prev
          : {
              ...prev,
              subject: lockedSubject,
              duration: resolveDurationForSubject(prev, lockedSubject)
            }
      );
    } else if (Array.isArray(assignedSubjects) && assignedSubjects.length > 0) {
      setForm((prev) =>
        assignedSubjects.includes(prev.subject)
          ? prev
          : {
              ...prev,
              subject: assignedSubjects[0],
              duration: resolveDurationForSubject(prev, assignedSubjects[0])
            }
      );
    } else {
      setForm((prev) => (prev.subject ? { ...prev, subject: "" } : prev));
    }
  }, [isAdmin, lockedSubject, subjectsKey]);

  useEffect(() => {
    if (!form.subject || isUnassignedTeacher) {
      setBank([]);
      setSelected([]);
      return;
    }
    setLoadingBank(true);
    setSelected([]);
    listBankBySubject(form.subject, { allowedSubjects: assignedSubjects })
      .then((list) => setBank(Array.isArray(list) ? list : []))
      .catch(() => toast.error("Không tải được câu hỏi của môn học này."))
      .finally(() => setLoadingBank(false));
  }, [form.subject, token, subjectsKey]);

  const applyPreset = (presetId) => {
    const preset = GDPT_2018_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    durationTouchedRef.current = true;
    setForm((prev) => ({ ...prev, duration: preset.duration }));
    setRand(preset.mc);
    setRandTf(preset.tf);
    setRandSa(preset.sa);
    toast.info(
      `Đã áp dụng ma trận: ${preset.mc} câu Phần I, ${preset.tf} câu Phần II, ${preset.sa} câu Phần III.`
    );
  };

  const handleRandomMatrixPick = () => {
    const result = pickMatrixQuestionsBySemester(bank, {
      mcCount: rand,
      tfCount: randTf,
      saCount: randSa,
      semesterMode: form.semester
    });
    const picked = result.pickedIds;
    setSelected(picked);

    if (picked.length === 0) {
      if (form.semester === "1" || form.semester === "2") {
        toast.warning(
          `Chưa có câu hỏi thuộc ${getSemesterLabel(form.semester)} trong ngân hàng. Chọn "Trộn Kỳ 1 + Kỳ 2" để lấy cả câu cũ chưa gán kỳ hoặc gán học kỳ cho câu hỏi.`
        );
      } else {
        toast.warning("Không có câu hỏi phù hợp để bốc theo ma trận.");
      }
      return;
    }

    if (form.semester === "mixed") {
      const { sem1, sem2, legacy } = result.countsBySemester;
      const parts = [];
      if (sem1 > 0) parts.push(`${sem1} câu Kỳ 1`);
      if (sem2 > 0) parts.push(`${sem2} câu Kỳ 2`);
      if (legacy > 0) parts.push(`${legacy} câu chưa phân kỳ`);
      toast.info(
        `Đã bốc ngẫu nhiên ${picked.length} câu hỏi${parts.length > 0 ? ` (${parts.join(", ")})` : ""}.`
      );
    } else {
      toast.info(
        `Đã bốc ngẫu nhiên ${picked.length} câu hỏi (${getSemesterLabel(form.semester)}) theo ma trận 3 phần.`
      );
    }
  };

  const handleCancelExamAi = ({ keepPartial = true } = {}) => {
    if (!examAiAbortRef.current) return;
    examCancelModeRef.current = keepPartial ? "keep" : "discard";
    setAiProgress((prev) =>
      prev
        ? {
            ...prev,
            message: keepPartial
              ? "Đang dừng và gom các câu đã đọc…"
              : "Đang hủy tiến trình quét…"
          }
        : prev
    );
    try {
      examAiAbortRef.current.abort();
    } catch {
      // ignore
    }
  };

  const handleExamFileSelected = async (fileOrFiles, useAi = false, aiOptions = {}) => {
    const fileList = Array.isArray(fileOrFiles)
      ? fileOrFiles.filter(Boolean)
      : fileOrFiles
        ? [fileOrFiles]
        : [];
    if (fileList.length === 0) return;

    const controller = useAi ? new AbortController() : null;
    if (controller) {
      examAiAbortRef.current = controller;
      examCancelModeRef.current = "keep";
    }
    setParsingMode(useAi ? "ai" : "local");
    setAiProgress(
      useAi || fileList.length > 1
        ? {
            stage: useAi ? "init" : "local",
            percent: useAi ? 5 : 20,
            extractedSoFar: 0,
            message: useAi
              ? "Đang khởi tạo trình đọc đề AI…"
              : `Đang đọc ${fileList.length} tệp Word / PDF…`
          }
        : null
    );
    setScannedPdfFile(null);
    setImportedPartialNotice(null);
    setImportValidationNotice("");
    setSubjectGuardError("");
    setDetectedSubjectBadge("");
    try {
      const batch = await runBatchExamImport({
        files: fileList,
        useAi,
        aiOptions,
        parseFile: parseExamFile,
        parseFileWithAI: parseExamFileWithAI,
        validateFile: (curFile, curQs) =>
          validateTeacherExamSubject({
            assignedSubjects,
            selectedSubject: lockedSubject || form.subject,
            title: fileList.length === 1 ? form.title : "",
            fileName: curFile.name,
            questions: curQs
          }),
        onProgress: (info) => setAiProgress(info),
        revokeQuestions: revokeQuestionsPreviewUrls,
        signal: controller?.signal,
        getCancelMode: () => examCancelModeRef.current
      });

      if (batch.discarded) {
        toast.info("Đã hủy quá trình đọc tệp bằng AI.");
        return;
      }

      if (batch.scannedPdfFile && batch.questions.length === 0) {
        setScannedPdfFile(batch.scannedPdfFile);
        toast.warning(batch.failed[0]?.reason || "Tệp PDF này là bản scan ảnh.");
        return;
      }

      if (batch.questions.length === 0) {
        const errMsg =
          batch.failed.length === 1
            ? batch.failed[0].reason
            : batch.failed.length > 1
              ? `Không thể đọc câu hỏi từ ${batch.failed.length} tệp đã chọn. ${batch.failed[0].fileName}: ${batch.failed[0].reason}`
              : "Không tìm thấy câu hỏi đúng cấu trúc trong tệp này. Kiểm tra lại định dạng câu hỏi hoặc thử 'Đọc PDF scan / Ảnh bằng AI'.";
        if (batch.failed.some((f) => f.code === "SUBJECT_REJECTED")) {
          setSubjectGuardError(errMsg);
          toast.error(errMsg);
        } else {
          toast.warning(errMsg);
        }
        return;
      }

      if (batch.detectedSubject) {
        setDetectedSubjectBadge(batch.detectedSubject);
        if (!lockedSubject && batch.suggestedSubject && batch.suggestedSubject !== form.subject) {
          setForm((prev) => ({
            ...prev,
            subject: batch.suggestedSubject,
            duration: resolveDurationForSubject(prev, batch.suggestedSubject)
          }));
        }
      }

      const partialNotice = batch.partial
        ? batch.partial
        : batch.failed.length > 0
          ? {
              message: `Đã bỏ qua ${batch.failed.length} tệp lỗi: ${batch.failed
                .map((f) => `${f.fileName} (${f.reason})`)
                .join("; ")}`
            }
          : null;

      revokeQuestionsPreviewUrls(importedQuestions);
      setImportedQuestions(batch.questions);
      setImportedFileName(batch.fileName);
      setImportedSourceFile(batch.sourceFile);
      setImportedComplexMathPdf(batch.hasComplexMathPdf);
      setImportedPartialNotice(partialNotice);

      if (!form.title.trim() && batch.succeeded.length === 1) {
        const baseTitle = batch.succeeded[0].fileName
          .replace(/\.(docx|pdf|png|jpe?g|webp)$/i, "")
          .replace(/[_-]+/g, " ")
          .trim();
        if (baseTitle) {
          setForm((prev) => ({ ...prev, title: baseTitle }));
          setFieldErrors((prev) => (prev.title ? { ...prev, title: "" } : prev));
        }
      }

      const missing = batch.stats?.missingAnswers || 0;
      const figCount = batch.stats?.extractedFigures || 0;
      const figSuffix = figCount > 0 ? ` và tự tách ${figCount} hình minh họa` : "";
      const fileSuffix =
        batch.succeeded.length > 1 ? ` từ ${batch.succeeded.length} tệp` : "";
      if (partialNotice) {
        toast.warning(partialNotice.message);
      } else if (missing > 0) {
        toast.warning(
          `Đã trích xuất ${batch.questions.length} câu hỏi${fileSuffix}${figSuffix}. Chọn đáp án bổ sung cho ${missing} câu còn thiếu bên dưới.`
        );
      } else {
        toast.success(
          `Đã trích xuất ${batch.questions.length} câu hỏi${fileSuffix}${figSuffix}, nhận diện đủ 100% đáp án.`
        );
      }
    } catch (err) {
      toast.error(err?.message || "Không thể đọc tệp đề thi. Kiểm tra lại tệp và thử lại.");
    } finally {
      if (controller && examAiAbortRef.current === controller) {
        examAiAbortRef.current = null;
      }
      setParsingMode(null);
      setAiProgress(null);
    }
  };

  const sanitizeImportedPayload = (list) =>
    list.map((q) => ({
      question_type: q.question_type || "multiple_choice",
      passage: q.passage ? String(q.passage).trim() : null,
      text: stripLeadingQuestionPrefix(q.text || ""),
      options: Array.isArray(q.options) ? q.options : [],
      short_answer: q.question_type === "short_answer" ? sanitizeShortAnswer(q.short_answer || "") : null,
      explanation: q.explanation || null,
      svg_code: q.svg_code || q.svgCode || null,
      image_url: q.image_url || q.imageUrl || null,
      image_note: q.image_note || q.imageNote || null
    }));

  const handleSave = async (e) => {
    e.preventDefault();
    const nextErrors = {
      title: !form.title.trim() ? "Nhập tên đề thi trước khi phát hành." : "",
      subject: !form.subject ? "Chọn môn học cho đề thi." : ""
    };
    setFieldErrors(nextErrors);
    if (nextErrors.title || nextErrors.subject) {
      const firstId = nextErrors.title ? "exam-title-input" : "exam-subject-select";
      const el = document.getElementById(firstId);
      if (el) {
        el.focus();
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    const scheduleErr = getScheduleRangeError(form.start_at, form.end_at);
    if (scheduleErr) {
      toast.error(scheduleErr);
      const endEl = document.getElementById("create-session-end-at");
      if (endEl) {
        endEl.focus();
        endEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    if (sourceMode === "file") {
      if (importedQuestions.length === 0) {
        toast.warning("Tải lên tệp Word (.docx) hoặc PDF (.pdf) có ít nhất 1 câu hỏi trước khi phát hành.");
        return;
      }
      const unresolved = importedQuestions.filter(
        (q) =>
          !q.answerDetected ||
          (q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer))
      );
      if (unresolved.length > 0) {
        setImportValidationNotice(
          `Còn ${unresolved.length} câu hỏi chưa có đáp án hợp lệ hoặc sai định dạng đáp số Phần III. Chọn đáp án cho các câu đang lọc bên dưới rồi bấm Phát hành đề thi.`
        );
        setFocusMissingSignal((n) => n + 1);
        toast.warning(`Còn ${unresolved.length} câu hỏi chưa rõ đáp án.`);
        return;
      }
    } else if (selected.length === 0) {
      toast.warning("Chọn ít nhất 1 câu hỏi từ Ngân hàng câu hỏi.");
      return;
    }

    const targetSubjectForCheck = lockedSubject || form.subject;
    const questionsForCheck =
      sourceMode === "file" ? importedQuestions : bank.filter((q) => selected.includes(q.id));
    const finalSubjectCheck = validateTeacherExamSubject({
      assignedSubjects,
      selectedSubject: targetSubjectForCheck,
      title: form.title,
      fileName: sourceMode === "file" ? importedFileName : "",
      questions: questionsForCheck
    });
    if (!finalSubjectCheck.allowed) {
      setSubjectGuardError(finalSubjectCheck.reason);
      toast.error(finalSubjectCheck.reason);
      return;
    }
    setSubjectGuardError("");

    setSaving(true);
    setSavingStatusText("Đang khởi tạo đề thi…");
    try {
      const targetSubject = lockedSubject || form.subject;
      const res = await createExam({
        ...form,
        subject: targetSubject,
        title: form.title.trim(),
        duration: Number(form.duration) || getDefaultExamDuration(targetSubject),
        created_by: activeUser?.id || activeUser?.uid || me?.id
      });

      let qs;
      let failedImages = 0;
      if (sourceMode === "file") {
        const uploadResult = await uploadImportedQuestionImages(importedQuestions, {
          target: "exam",
          examId: res.id,
          continueOnError: true,
          onProgress: ({ uploaded, total }) =>
            setSavingStatusText(`Đang tải ảnh minh họa (${uploaded}/${total})…`)
        });
        failedImages = uploadResult.failedCount || 0;
        setSavingStatusText("Đang lưu câu hỏi đề thi…");
        qs = sanitizeImportedPayload(uploadResult.questions);
      } else {
        qs = bank.filter((q) => selected.includes(q.id));
      }

      await addQuestionsBatchToExam(res.id, qs);

      if (sourceMode === "file" && alsoSaveToBank) {
        setSavingStatusText("Đang lưu đồng thời vào Ngân hàng câu hỏi…");
        await createBankQuestionsBatch(
          targetSubject,
          form.grade_level,
          qs,
          form.semester === "2" ? "2" : "1"
        );
      }

      revokeQuestionsPreviewUrls(importedQuestions);
      if (failedImages > 0) {
        toast.warning(
          `Đã phát hành đề thi nhưng chưa tải được ${failedImages} hình minh họa. Mở phần Sửa & cài đặt đề thi để tải lại ảnh cho các câu còn thiếu.`
        );
      } else {
        toast.success("Đã phát hành đề thi.");
      }
      refresh();
    } catch (err) {
      toast.error(err?.message || "Không thể phát hành đề thi. Kiểm tra kết nối và thử lại.");
    } finally {
      setSaving(false);
      setSavingStatusText("");
    }
  };

  const activeQs =
    sourceMode === "file"
      ? importedQuestions
      : bank.filter((q) => selected.includes(q.id));
  const selMc = activeQs.filter((q) => (q.question_type || "multiple_choice") === "multiple_choice").length;
  const selTf = activeQs.filter((q) => q.question_type === "true_false").length;
  const selSa = activeQs.filter((q) => q.question_type === "short_answer").length;

  const semesterBank = filterBankQuestionsBySemester(bank, form.semester);

  const visibleBank = semesterBank.filter((q) => {
    const qType = q.question_type || "multiple_choice";
    if (typeFilter !== "all" && qType !== typeFilter) return false;
    if (!bankFilter.trim()) return true;
    const kw = bankFilter.trim().toLowerCase();
    return q.text?.toLowerCase().includes(kw) || q.passage?.toLowerCase().includes(kw);
  });

  if (isUnassignedTeacher) {
    return (
      <div className="stack-lg">
        <div className="page-head">
          <div className="page-head-copy">
            <h1>Ra đề chuẩn GDPT 2018</h1>
            <p className="page-sub">
              Nhập từ tệp Word / PDF hoặc bốc câu hỏi từ Ngân hàng câu hỏi theo cấu trúc 3 phần.
            </p>
          </div>
        </div>
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Tài khoản chưa được phân công bộ môn"
          description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi soạn câu hỏi hoặc phát hành đề thi."
        />
      </div>
    );
  }

  return (
    <form className="stack-lg" onSubmit={handleSave} noValidate>
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Ra đề chuẩn GDPT 2018</h1>
          <p className="page-sub">
            Nhập từ tệp Word / PDF hoặc bốc câu hỏi từ Ngân hàng câu hỏi theo cấu trúc 3 phần.
          </p>
        </div>

        <div className="page-actions">
          <span className="tag tag-accent num">
            {sourceMode === "file" ? "Từ tệp" : "Đã chọn"}: {selMc} P.I, {selTf} P.II, {selSa} P.III
          </span>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving}
            aria-busy={saving ? "true" : undefined}
          >
            <SaveIcon size={16} />
            <span>{saving ? savingStatusText || "Đang phát hành…" : "Phát hành đề thi"}</span>
          </button>
        </div>
      </div>

      <section className="surface-card stack-md" aria-label="Thông tin đề thi THPT">
        <div className="auth-row">
          <h2>{sourceMode === "bank" ? "Thông tin chung & ma trận Bộ GD&ĐT" : "Thông tin chung đề thi"}</h2>
          {sourceMode === "bank" ? (
            <select
              className="field-select"
              style={{ width: "auto" }}
              aria-label="Áp dụng cấu trúc đề mẫu Bộ GD&ĐT"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) applyPreset(e.target.value);
              }}
            >
              <option value="">Chọn cấu trúc đề mẫu…</option>
              {GDPT_2018_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="split-2">
          <div className="field">
            <label className="field-label" htmlFor="exam-title-input">
              Tên đề thi
            </label>
            <input
              id="exam-title-input"
              type="text"
              className="field-input"
              placeholder="Ví dụ: Đề thi thử Tốt nghiệp THPT 2026 môn Toán - Đề số 01"
              aria-invalid={fieldErrors.title ? "true" : undefined}
              value={form.title}
              onChange={(e) => {
                setForm({ ...form, title: e.target.value });
                if (fieldErrors.title) setFieldErrors((prev) => ({ ...prev, title: "" }));
              }}
            />
            {fieldErrors.title ? (
              <div className="field-error" role="alert">
                {fieldErrors.title}
              </div>
            ) : null}
          </div>

          <div className="split-equal">
            <div className="field">
              <label className="field-label" htmlFor="exam-grade-select">
                Khối lớp
              </label>
              <select
                id="exam-grade-select"
                className="field-select"
                value={form.grade_level}
                onChange={(e) => setForm({ ...form, grade_level: e.target.value })}
              >
                {GRADE_LEVELS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="exam-semester-select">
                Học kỳ
              </label>
              <select
                id="exam-semester-select"
                className="field-select"
                value={form.semester}
                onChange={(e) => setForm({ ...form, semester: e.target.value })}
              >
                {EXAM_SEMESTER_OPTIONS.map((sem) => (
                  <option key={sem.value} value={sem.value}>
                    {sem.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="exam-subject-select">
                {isSingleSubjectTeacher ? "Bộ môn phụ trách" : "Môn học"}
              </label>
              {isSingleSubjectTeacher ? (
                <div
                  id="exam-subject-select"
                  className="well"
                  style={{ padding: "8px 12px" }}
                >
                  <strong>Bộ môn phụ trách: {lockedSubject}</strong>
                </div>
              ) : (
                <select
                  id="exam-subject-select"
                  className="field-select"
                  aria-invalid={fieldErrors.subject ? "true" : undefined}
                  value={form.subject}
                  onChange={(e) => {
                    const nextSubject = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      subject: nextSubject,
                      duration: resolveDurationForSubject(prev, nextSubject)
                    }));
                    if (fieldErrors.subject) setFieldErrors((prev) => ({ ...prev, subject: "" }));
                  }}
                >
                  {isAdmin ? <option value="">Chọn môn học…</option> : null}
                  {subjectOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
              {fieldErrors.subject ? (
                <div className="field-error" role="alert">
                  {fieldErrors.subject}
                </div>
              ) : null}
              {detectedSubjectBadge && !subjectGuardError ? (
                <p className="page-sub" style={{ marginTop: "4px" }}>
                  Hệ thống tự động nhận diện đề thuộc môn <strong>{detectedSubjectBadge}</strong>.
                </p>
              ) : null}
            </div>
          </div>
          {subjectGuardError ? (
            <div className="well" role="alert" style={{ borderColor: "var(--color-error-border)", background: "var(--color-error-wash)" }}>
              <strong style={{ color: "var(--color-error-ink)" }}>Không đúng bộ môn phụ trách</strong>
              <p className="page-sub" style={{ color: "var(--color-error-ink)", marginTop: "4px" }}>
                {subjectGuardError}
              </p>
            </div>
          ) : null}
        </div>

        <div className="row-wrap">
          <div className="field" style={{ width: "140px" }}>
            <label className="field-label" htmlFor="exam-duration-input">
              Thời gian (phút)
            </label>
            <input
              id="exam-duration-input"
              type="number"
              min={1}
              max={180}
              className="field-input num"
              value={form.duration}
              onChange={(e) => {
                durationTouchedRef.current = true;
                setForm({ ...form, duration: e.target.value });
              }}
            />
          </div>
        </div>

        <div className="well anti-cheat-bar">
          <label className="anti-cheat-toggle">
            <input
              type="checkbox"
              checked={Boolean(form.anti_cheat_enabled)}
              onChange={(e) => setForm({ ...form, anti_cheat_enabled: e.target.checked })}
            />
            <span>Bật chế độ chống gian lận (Fullscreen, chặn chuyển tab, copy/paste, chuột phải, DevTools)</span>
          </label>
          <label className="row-wrap">
            <span className="field-label">Số lần vi phạm tối đa:</span>
            <input
              type="number"
              min={1}
              max={20}
              className="field-input num"
              style={{ width: "76px" }}
              value={form.max_violations}
              disabled={!form.anti_cheat_enabled}
              onChange={(e) => setForm({ ...form, max_violations: Number(e.target.value) || 3 })}
            />
          </label>
        </div>
        <div className="well anti-cheat-bar">
          <div className="row-wrap">
            <span className="field-label">Nguồn câu hỏi đề thi:</span>
            <div className="segmented" role="group" aria-label="Chọn nguồn câu hỏi tạo đề">
              <button
                type="button"
                className={`seg-btn ${sourceMode === "file" ? "is-active" : ""}`}
                onClick={() => setSourceMode("file")}
              >
                Nhập từ tệp Word / PDF
              </button>
              <button
                type="button"
                className={`seg-btn ${sourceMode === "bank" ? "is-active" : ""}`}
                onClick={() => setSourceMode("bank")}
              >
                Bốc từ Ngân hàng câu hỏi
              </button>
            </div>
          </div>

          {sourceMode === "file" ? (
            <label className="check-label">
              <input
                type="checkbox"
                checked={alsoSaveToBank}
                onChange={(e) => setAlsoSaveToBank(e.target.checked)}
              />
              <span>Lưu đồng thời bộ câu hỏi vào Ngân hàng câu hỏi</span>
            </label>
          ) : null}
        </div>
      </section>

      <section className="surface-card stack-md" aria-label="Cấu hình ca thi và phân lớp">
        <ExamSessionConfigPanel
          idPrefix="create-session"
          value={form}
          onChange={(next) => setForm(next)}
          disabled={saving}
        />
      </section>

      {sourceMode === "file" ? (
        <section className="surface-card stack-md" aria-label="Nhập từ tệp Word hoặc PDF">
          <div className="auth-row">
            <div>
              <h2>Nhập từ tệp Word / PDF</h2>
              <p className="page-sub">
                Tự động nhận diện 3 phần thi và đáp án từ dấu *, tô nền, gạch chân, màu chữ, dòng Đáp án hoặc bảng đáp án cuối đề.
              </p>
            </div>
          </div>

          {importedQuestions.length === 0 ? (
            <ExamUploadDropzone
              onFileSelected={(f) => handleExamFileSelected(f, false)}
              onFilesSelected={(files) => handleExamFileSelected(files, false)}
              onAiFileSelected={(f, opts) => handleExamFileSelected(f, true, opts)}
              onAiFilesSelected={(files) => handleExamFileSelected(files, true)}
              onCancelAi={handleCancelExamAi}
              loadingMode={parsingMode}
              aiProgress={aiProgress}
              scannedPdfFile={scannedPdfFile}
              onSwitchToAi={(f) => handleExamFileSelected(f, true)}
              label="Kéo thả hoặc chọn một hoặc nhiều tệp đề thi Word / PDF"
              hint="Chọn nhiều tệp cùng lúc để gộp tự động câu hỏi. File Word (.docx) đọc trực tiếp chuẩn MathType; file PDF / Ảnh đọc bằng AI để giữ nguyên công thức, bảng biểu và tự cắt hình vẽ."
            />
          ) : (
            <>
              {importedPartialNotice ? (
                <div className="import-partial-banner" role="status">
                  <AlertTriangleIcon size={18} />
                  <div className="import-partial-banner-body">
                    <strong>
                      {importedPartialNotice.aborted
                        ? "Đã dừng quét theo yêu cầu — giữ lại các câu đã đọc"
                        : "Quét dừng giữa chừng — đã tự động giữ lại kết quả"}
                    </strong>
                    <p>{importedPartialNotice.message}</p>
                    {importedPartialNotice.resumeRange ? (
                      <p className="import-partial-resume">
                        Phạm vi trang còn lại để quét tiếp sau:{" "}
                        <code>{importedPartialNotice.resumeRange}</code>
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <ImportedQuestionsEditor
              questions={importedQuestions}
              onChange={setImportedQuestions}
              fileName={importedFileName}
              sourceFile={importedSourceFile}
              subject={form.subject}
              gradeLevel={form.grade_level}
              hasComplexMathType={importedComplexMathPdf}
              onSwitchToAi={(f) => handleExamFileSelected(f, true)}
              switchingToAi={parsingMode === "ai"}
              onUploadImage={uploadBankImageToStorage}
              focusMissingSignal={focusMissingSignal}
              validationNotice={importValidationNotice}
              onClear={() => {
                revokeQuestionsPreviewUrls(importedQuestions);
                setImportedQuestions([]);
                setImportedFileName("");
                setImportedSourceFile(null);
                setImportedComplexMathPdf(false);
                setImportedPartialNotice(null);
                setImportValidationNotice("");
              }}
            />
            </>
          )}
        </section>
      ) : !form.subject ? (
        <EmptyState
          icon={<DatabaseIcon size={24} />}
          title="Chọn môn học để tải Ngân hàng câu hỏi"
          description="Câu hỏi Phần I, Phần II và Phần III thuộc môn học đã chọn sẽ hiển thị tại đây để bạn chọn thủ công hoặc bốc ngẫu nhiên."
        />
      ) : loadingBank ? (
        <TableSkeleton rows={5} cols={2} />
      ) : bank.length === 0 ? (
        <EmptyState
          icon={<PlusCircleIcon size={24} />}
          title="Môn học này chưa có câu hỏi"
          description="Mở mục Ngân hàng câu hỏi để nhập từ tệp Word / PDF hoặc nạp bộ câu hỏi mẫu 2018."
        />
      ) : (
        <section className="surface-card stack-md" aria-label="Chọn câu hỏi theo 3 phần">
          <div className="well row-wrap">
            <span className="field-label">Chọn nguồn học kỳ:</span>
            <div className="segmented" role="group" aria-label="Chọn học kỳ bốc câu hỏi">
              {EXAM_SEMESTER_OPTIONS.map((sem) => {
                const count = filterBankQuestionsBySemester(bank, sem.value).length;
                return (
                  <button
                    key={sem.value}
                    type="button"
                    className={`seg-btn ${form.semester === sem.value ? "is-active" : ""}`}
                    onClick={() => setForm((prev) => ({ ...prev, semester: sem.value }))}
                  >
                    {sem.value === "mixed" ? `Trộn Kỳ 1 + Kỳ 2 (${count})` : `${sem.shortLabel} (${count})`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="well row-wrap">
            <span className="field-label">Bốc ngẫu nhiên theo ma trận:</span>
            <label className="row-wrap">
              <span className="page-sub">Phần I</span>
              <input
                type="number"
                min={0}
                className="field-input num"
                style={{ width: "68px" }}
                aria-label="Số câu Phần I"
                value={rand}
                onChange={(e) => setRand(e.target.value)}
              />
            </label>
            <label className="row-wrap">
              <span className="page-sub">Phần II</span>
              <input
                type="number"
                min={0}
                className="field-input num"
                style={{ width: "68px" }}
                aria-label="Số câu Phần II"
                value={randTf}
                onChange={(e) => setRandTf(e.target.value)}
              />
            </label>
            <label className="row-wrap">
              <span className="page-sub">Phần III</span>
              <input
                type="number"
                min={0}
                className="field-input num"
                style={{ width: "68px" }}
                aria-label="Số câu Phần III"
                value={randSa}
                onChange={(e) => setRandSa(e.target.value)}
              />
            </label>
            <button type="button" className="btn btn-secondary" onClick={handleRandomMatrixPick}>
              <ShuffleIcon size={16} />
              <span>Bốc câu hỏi</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const poolIds = semesterBank.map((q) => q.id);
                const allSelected =
                  poolIds.length > 0 && poolIds.every((id) => selected.includes(id));
                setSelected(allSelected ? [] : poolIds);
              }}
            >
              {semesterBank.length > 0 && semesterBank.every((q) => selected.includes(q.id))
                ? "Bỏ chọn tất cả"
                : "Chọn tất cả"}
            </button>
          </div>

          <div className="filter-bar">
            <div className="field-control filter-bar-search">
              <span className="field-leading-icon">
                <SearchIcon size={18} />
              </span>
              <input
                type="search"
                aria-label="Lọc câu hỏi trong ngân hàng"
                className="field-input has-leading-icon"
                placeholder="Tìm nội dung câu hỏi…"
                value={bankFilter}
                onChange={(e) => setBankFilter(e.target.value)}
              />
            </div>

            <div className="segmented" role="group" aria-label="Lọc theo dạng câu hỏi">
              <button
                type="button"
                className={`seg-btn ${typeFilter === "all" ? "is-active" : ""}`}
                onClick={() => setTypeFilter("all")}
              >
                Tất cả ({semesterBank.length})
              </button>
              {QUESTION_TYPES.map((t) => {
                const cnt = semesterBank.filter(
                  (q) => (q.question_type || "multiple_choice") === t.value
                ).length;
                return (
                  <button
                    key={t.value}
                    type="button"
                    className={`seg-btn ${typeFilter === t.value ? "is-active" : ""}`}
                    onClick={() => setTypeFilter(t.value)}
                  >
                    {t.partLabel} ({cnt})
                  </button>
                );
              })}
            </div>
          </div>

          {visibleBank.length === 0 ? (
            <EmptyState
              icon={<DatabaseIcon size={24} />}
              title="Chưa có câu hỏi phù hợp trong học kỳ đã chọn"
              description={
                form.semester === "1" || form.semester === "2"
                  ? `Chưa có câu hỏi nào được gán ${getSemesterLabel(form.semester)}. Chọn "Trộn Kỳ 1 + Kỳ 2" để dùng toàn bộ ngân hàng hoặc cập nhật học kỳ trong Ngân hàng câu hỏi.`
                  : "Thử đổi từ khóa tìm kiếm hoặc bộ lọc phần thi."
              }
            />
          ) : (
          <div className="scroll-box ruled-list">
            {visibleBank.map((q, idx) => {
              const checked = selected.includes(q.id);
              const meta = getQuestionTypeMeta(q.question_type);
              return (
                <label key={q.id} className="ruled-item check-label">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => setSelected(prev => prev.includes(q.id) ? prev.filter(i => i !== q.id) : [...prev, q.id])}
                  />
                  <span>
                    <span className="tag">{meta.partLabel}</span>{" "}
                    {q.semester ? (
                      <>
                        <span className="tag">{getSemesterLabel(q.semester, { short: true })}</span>{" "}
                      </>
                    ) : null}
                    {q.passage && String(q.passage).trim() ? (
                      <>
                        <span className="tag tag-accent">Đọc hiểu</span>{" "}
                      </>
                    ) : null}
                    <strong className="num">Câu {idx + 1}:</strong>{" "}
                    <MathText text={stripLeadingQuestionPrefix(q.text)} />
                  </span>
                </label>
              );
            })}
          </div>
          )}
        </section>
      )}
    </form>
  );
}

// --- 5. NGÂN HÀNG CÂU HỎI 3 DẠNG GDPT 2018 & IMPORT WORD ---
export function QuestionBankManager({ token, me, readOnly = false }) {
  const [subjects, setSubjects] = useState([]);
  const [selectedSub, setSelectedSub] = useState("");
  const [gradeLevel, setGradeLevel] = useState("12");
  const [semester, setSemester] = useState("1");
  const [listGradeFilter, setListGradeFilter] = useState("all");
  const [listSemesterFilter, setListSemesterFilter] = useState("all");
  const [questionType, setQuestionType] = useState("multiple_choice");
  const [questions, setQuestions] = useState([]);
  const [loadingQs, setLoadingQs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [passage, setPassage] = useState("");
  const [qText, setQText] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [svgCode, setSvgCode] = useState("");
  const [imageNote, setImageNote] = useState("");
  const [opts, setOpts] = useState(["", "", "", ""]);
  const [correct, setCorrect] = useState(0);
  const [tfCorrects, setTfCorrects] = useState([true, false, true, false]);
  const [shortAnswer, setShortAnswer] = useState("");
  const [newSub, setNewSub] = useState("");
  const [editId, setEditId] = useState(null);
  const [listTypeFilter, setListTypeFilter] = useState("all");
  const [filterText, setFilterText] = useState("");
  const [entryMode, setEntryMode] = useState("import");
  const [savingImport, setSavingImport] = useState(false);
  const [savingImportLabel, setSavingImportLabel] = useState("");
  const [modalFocusMissingSignal, setModalFocusMissingSignal] = useState(0);
  const [modalValidationNotice, setModalValidationNotice] = useState("");
  const [modalSubjectError, setModalSubjectError] = useState("");
  const location = useLocation();
  const { toast, confirm } = useFeedback();
  const {
    bankJob,
    previewOpen: previewModalOpen,
    setPreviewOpen: setPreviewModalOpen,
    startBankImport,
    cancelBankImport,
    clearBankJob,
    updateBankJobQuestions: setPreviewQuestions
  } = useBackgroundImport();
  const parsingImportMode = bankJob.status === "running" ? bankJob.mode : null;
  const bankAiProgress = bankJob.status === "running" ? bankJob.progress : null;
  const scannedPdfFile = bankJob.scannedPdfFile;
  const previewFileName = bankJob.fileName;
  const previewSourceFile = bankJob.sourceFile;
  const previewComplexMathPdf = bankJob.hasComplexMathPdf;
  const previewQuestions = bankJob.questions;
  const {
    isAdmin,
    isAdminReadOnly,
    assignedSubjects,
    subjectsKey,
    isUnassignedTeacher,
    isSingleSubjectTeacher,
    lockedSubject
  } = useSubjectScope(me);
  const isReadOnly = Boolean(readOnly || isAdminReadOnly);

  const loadQs = (s) => {
    if (!s || isUnassignedTeacher) {
      setQuestions([]);
      return;
    }
    setLoadingQs(true);
    listBankBySubject(s, { allowedSubjects: assignedSubjects })
      .then((list) => setQuestions(Array.isArray(list) ? list : []))
      .catch(() => toast.error("Không thể tải Ngân hàng câu hỏi. Kiểm tra kết nối và thử lại."))
      .finally(() => setLoadingQs(false));
  };

  const loadSubs = () => {
    if (isUnassignedTeacher) {
      setSubjects([]);
      setSelectedSub("");
      return Promise.resolve();
    }
    return listBankSubjects({ allowedSubjects: assignedSubjects })
      .then((list) => {
        const arr = Array.isArray(list) ? list : [];
        setSubjects(arr);
        if (!isAdmin) {
          if (lockedSubject) {
            setSelectedSub(lockedSubject);
          } else if (arr.length > 0 && !arr.includes(selectedSub)) {
            setSelectedSub(arr[0]);
          }
        } else if (!selectedSub && arr.length > 0) {
          setSelectedSub(arr[0]);
        }
      })
      .catch(() => console.error("Không tải được danh mục môn"));
  };

  useEffect(() => {
    loadSubs();
  }, [subjectsKey]);

  useEffect(() => {
    if (!isAdmin) {
      setNewSub("");
      if (lockedSubject && selectedSub !== lockedSubject) {
        setSelectedSub(lockedSubject);
      } else if (
        Array.isArray(assignedSubjects) &&
        assignedSubjects.length > 0 &&
        !assignedSubjects.includes(selectedSub)
      ) {
        setSelectedSub(assignedSubjects[0]);
      }
    }
  }, [isAdmin, lockedSubject, subjectsKey]);

  useEffect(() => {
    if (selectedSub && !isUnassignedTeacher) loadQs(selectedSub);
  }, [selectedSub, subjectsKey]);

  useEffect(() => {
    if (!lockedSubject && bankJob.status === "ready" && bankJob.suggestedSubject) {
      setSelectedSub(bankJob.suggestedSubject);
    }
  }, [lockedSubject, bankJob.status, bankJob.suggestedSubject]);

  const handleBankFileSelected = async (fileOrFiles, useAi = false, aiOptions = {}) => {
    if (isReadOnly) return;
    const files = Array.isArray(fileOrFiles)
      ? fileOrFiles.filter(Boolean)
      : fileOrFiles
        ? [fileOrFiles]
        : [];
    if (files.length === 0) return;
    setModalValidationNotice("");
    setModalSubjectError("");
    await startBankImport({
      file: files.length === 1 ? files[0] : null,
      files,
      useAi,
      aiOptions,
      assignedSubjects,
      selectedSubject: lockedSubject || selectedSub,
      lockedSubject,
      returnPath: location.pathname || "/teacher/question-bank"
    });
  };

  const handleConfirmBankImport = async () => {
    if (isReadOnly) return;
    if (previewQuestions.length === 0) return;
    const sub = isAdmin ? newSub.trim() || selectedSub : lockedSubject || selectedSub;
    if (!sub) {
      setModalSubjectError(
        isAdmin
          ? "Chọn môn học hoặc nhập tên chuyên đề trước khi lưu."
          : "Chọn bộ môn phụ trách trước khi lưu."
      );
      const el = document.getElementById("modal-dest-subject");
      if (el) el.focus();
      return;
    }
    setModalSubjectError("");

    const confirmSubjectCheck = validateTeacherExamSubject({
      assignedSubjects,
      selectedSubject: sub,
      fileName: previewFileName,
      questions: previewQuestions
    });
    if (!confirmSubjectCheck.allowed) {
      setModalSubjectError(confirmSubjectCheck.reason);
      toast.error(confirmSubjectCheck.reason);
      return;
    }

    const unresolved = previewQuestions.filter(
      (q) =>
        !q.answerDetected ||
        (q.question_type === "short_answer" && !isValidShortAnswerFormat(q.short_answer))
    );
    if (unresolved.length > 0) {
      setModalValidationNotice(
        `Còn ${unresolved.length} câu hỏi chưa có đáp án hợp lệ hoặc sai định dạng đáp số Phần III. Chọn đáp án cho các câu đang lọc bên dưới rồi bấm Lưu.`
      );
      setModalFocusMissingSignal((n) => n + 1);
      toast.warning(`Còn ${unresolved.length} câu hỏi chưa rõ đáp án.`);
      return;
    }

    setSavingImport(true);
    setSavingImportLabel("Đang chuẩn bị dữ liệu…");
    try {
      const uploadResult = await uploadImportedQuestionImages(previewQuestions, {
        target: "bank",
        continueOnError: true,
        onProgress: ({ uploaded, total }) =>
          setSavingImportLabel(`Đang tải ảnh minh họa (${uploaded}/${total})…`)
      });
      setSavingImportLabel("Đang lưu vào Ngân hàng câu hỏi…");
      const payload = uploadResult.questions.map((q) => ({
        question_type: q.question_type || "multiple_choice",
        passage: q.passage ? String(q.passage).trim() : null,
        text: stripLeadingQuestionPrefix(q.text || ""),
        options: Array.isArray(q.options) ? q.options : [],
        short_answer:
          q.question_type === "short_answer" ? sanitizeShortAnswer(q.short_answer || "") : null,
        explanation: q.explanation || null,
        svg_code: q.svg_code || q.svgCode || null,
        image_url: q.image_url || q.imageUrl || null,
        image_note: q.image_note || q.imageNote || null
      }));

      await createBankQuestionsBatch(sub, gradeLevel, payload, semester);
      if (uploadResult.failedCount > 0) {
        toast.warning(
          `Đã lưu ${payload.length} câu hỏi vào ngân hàng môn ${sub}, nhưng chưa tải được ${uploadResult.failedCount} hình minh họa. Mở từng câu để tải lại ảnh.`
        );
      } else {
        toast.success(`Đã lưu ${payload.length} câu hỏi vào ngân hàng môn ${sub}.`);
      }
      clearBankJob();
      setModalValidationNotice("");
      await loadSubs();
      setSelectedSub(sub);
      setNewSub("");
      loadQs(sub);
    } catch (err) {
      toast.error(err?.message || "Không thể lưu câu hỏi vào Ngân hàng câu hỏi. Kiểm tra kết nối và thử lại.");
    } finally {
      setSavingImport(false);
      setSavingImportLabel("");
    }
  };

  const handleSeedSample = async () => {
    if (isReadOnly) return;
    const sub = isAdmin
      ? newSub.trim() || selectedSub || "Toán"
      : lockedSubject || selectedSub || assignedSubjects?.[0];
    if (!sub) return;
    try {
      await createBankQuestionsBatch(sub, gradeLevel, SAMPLE_THPT_2018_QUESTIONS, semester);
      toast.success(`Đã lưu ${SAMPLE_THPT_2018_QUESTIONS.length} câu hỏi mẫu đủ 3 phần vào ngân hàng môn ${sub}.`);
      await loadSubs();
      setSelectedSub(sub);
      setNewSub("");
      loadQs(sub);
    } catch (err) {
      toast.error(err?.message || "Không thể nạp câu hỏi mẫu. Kiểm tra kết nối và thử lại.");
    }
  };

  const startEdit = (q) => {
    if (isReadOnly) return;
    const qType = q.question_type || "multiple_choice";
    setEntryMode("manual");
    setEditId(q.id);
    setQuestionType(qType);
    setGradeLevel(normalizeGradeLevel(q.grade_level));
    setSemester(q.semester === "2" ? "2" : "1");
    setPassage(q.passage || "");
    setQText(q.text);
    setImageUrl(q.imageUrl || q.image_url || "");
    setSvgCode(q.svgCode || q.svg_code || "");
    setImageNote(q.imageNote || q.image_note || "");
    if (qType === "short_answer") {
      setShortAnswer(q.short_answer || "");
      setOpts(["", "", "", ""]);
    } else if (qType === "true_false") {
      setOpts(["", "", "", ""].map((_, idx) => q.options?.[idx]?.text || ""));
      setTfCorrects([0, 1, 2, 3].map((idx) => Boolean(q.options?.[idx]?.is_correct)));
    } else {
      setOpts(["", "", "", ""].map((_, idx) => q.options?.[idx]?.text || ""));
      const cIdx = q.options?.findIndex((o) => o.is_correct);
      setCorrect(cIdx >= 0 ? cIdx : 0);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetForm = () => {
    setEditId(null);
    setPassage("");
    setQText("");
    setImageUrl("");
    setSvgCode("");
    setImageNote("");
    setOpts(["", "", "", ""]);
    setCorrect(0);
    setTfCorrects([true, false, true, false]);
    setShortAnswer("");
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isReadOnly) return;
    const sub = isAdmin ? newSub.trim() || selectedSub : lockedSubject || selectedSub;
    if (!sub || !qText.trim()) {
      toast.warning("Chọn môn học và nhập nội dung câu hỏi trước khi lưu.");
      return;
    }

    const cleanPassage = passage.trim() || null;
    let payload;
    if (questionType === "short_answer") {
      const cleanAns = sanitizeShortAnswer(shortAnswer);
      if (!isValidShortAnswerFormat(cleanAns)) {
        toast.warning("Nhập đáp số Phần III là số hợp lệ, tối đa 4 ký tự (ví dụ: -2,5).");
        return;
      }
      payload = {
        subject: sub,
        grade_level: gradeLevel,
        semester,
        question_type: "short_answer",
        passage: cleanPassage,
        short_answer: cleanAns,
        imageUrl: imageUrl || null,
        svgCode: svgCode || null,
        imageNote: imageNote.trim() || null,
        text: qText.trim(),
        options: []
      };
    } else if (questionType === "true_false") {
      if (opts.some((t) => !t.trim())) {
        toast.warning("Nhập đầy đủ 4 mệnh đề a, b, c, d trước khi lưu.");
        return;
      }
      const codes = ["a", "b", "c", "d"];
      payload = {
        subject: sub,
        grade_level: gradeLevel,
        semester,
        question_type: "true_false",
        passage: cleanPassage,
        imageUrl: imageUrl || null,
        svgCode: svgCode || null,
        imageNote: imageNote.trim() || null,
        text: qText.trim(),
        options: opts.map((t, i) => ({
          code: codes[i],
          text: t.trim(),
          is_correct: Boolean(tfCorrects[i])
        }))
      };
    } else {
      if (opts.some((t) => !t.trim())) {
        toast.warning("Nhập đầy đủ 4 phương án A, B, C, D trước khi lưu.");
        return;
      }
      payload = {
        subject: sub,
        grade_level: gradeLevel,
        semester,
        question_type: "multiple_choice",
        passage: cleanPassage,
        imageUrl: imageUrl || null,
        svgCode: svgCode || null,
        imageNote: imageNote.trim() || null,
        text: qText.trim(),
        options: opts.map((t, i) => ({
          text: t.trim(),
          code: String.fromCharCode(65 + i),
          is_correct: i === correct
        }))
      };
    }

    setSaving(true);
    try {
      if (editId) {
        await updateBankQuestion(editId, payload);
        toast.success("Đã cập nhật câu hỏi.");
      } else {
        await createBankQuestion(payload);
        toast.success(`Đã lưu câu hỏi vào ngân hàng môn ${sub}.`);
      }
      resetForm();
      await loadSubs();
      setSelectedSub(sub);
      setNewSub("");
      loadQs(sub);
    } catch (err) {
      toast.error(err?.message || "Không thể lưu câu hỏi. Kiểm tra kết nối và thử lại.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteQuestion = async (qId) => {
    if (isReadOnly) return;
    const ok = await confirm({
      title: "Xóa câu hỏi khỏi Ngân hàng câu hỏi?",
      description: "Câu hỏi này sẽ bị xóa vĩnh viễn khỏi Ngân hàng câu hỏi của môn học.",
      confirmLabel: "Xóa câu hỏi",
      cancelLabel: "Hủy",
      variant: "danger"
    });
    if (!ok) return;

    try {
      await deleteBankQuestion(qId);
      toast.success("Đã xóa câu hỏi.");
      loadQs(selectedSub);
    } catch {
      toast.error("Không thể xóa câu hỏi. Kiểm tra kết nối và thử lại.");
    }
  };

  const allSubjectChoices = isAdmin
    ? Array.from(new Set([...THPT_SUBJECTS, ...subjects]))
    : assignedSubjects || [];
  const filteredQuestions = questions.filter((q) => {
    if (isReadOnly && listGradeFilter !== "all" && normalizeGradeLevel(q.grade_level) !== listGradeFilter) {
      return false;
    }
    if (listSemesterFilter !== "all") {
      const qSem = q.semester === "1" || q.semester === "2" ? q.semester : "";
      if (qSem !== listSemesterFilter) return false;
    }
    const qt = q.question_type || "multiple_choice";
    if (listTypeFilter !== "all" && qt !== listTypeFilter) return false;
    if (!filterText.trim()) return true;
    const kw = filterText.trim().toLowerCase();
    return q.text?.toLowerCase().includes(kw) || q.passage?.toLowerCase().includes(kw);
  });

  const saPreviewChars = String(shortAnswer || "").split("");
  const targetSubjectLabel = isAdmin ? newSub.trim() || selectedSub : lockedSubject || selectedSub;

  if (isUnassignedTeacher) {
    return (
      <div className="stack-lg">
        <div className="page-head">
          <div className="page-head-copy">
            <h1>Ngân hàng câu hỏi GDPT 2018</h1>
            <p className="page-sub">
              Nhập từ tệp Word / PDF hoặc soạn từng câu theo 3 định dạng chuẩn Bộ GD&ĐT (Phần I, Phần II, Phần III).
            </p>
          </div>
        </div>
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Tài khoản chưa được phân công bộ môn"
          description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi soạn câu hỏi hoặc phát hành đề thi."
        />
      </div>
    );
  }

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Ngân hàng câu hỏi GDPT 2018</h1>
          <p className="page-sub">
            {isReadOnly
              ? "Tra cứu ngân hàng câu hỏi các bộ môn theo 3 định dạng chuẩn Bộ GD&ĐT (chế độ chỉ xem)."
              : "Nhập từ tệp Word / PDF hoặc soạn từng câu theo 3 định dạng chuẩn Bộ GD&ĐT (Phần I, Phần II, Phần III)."}
          </p>
        </div>

        <div className="page-actions">
          {isReadOnly ? (
            <span className="tag">Chế độ chỉ xem</span>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={handleSeedSample}>
              <PlusCircleIcon size={16} />
              <span>Nạp bộ câu hỏi mẫu 2018</span>
            </button>
          )}
        </div>
      </div>

      <div className={isReadOnly ? "stack-md" : "split-2"}>
        {/* CỘT TRÁI: NHẬP TỪ TỆP HOẶC SOẠN TỪNG CÂU (CHỈ GIÁO VIÊN) */}
        {!isReadOnly ? (
        <section className="surface-card stack-md" aria-label="Thêm câu hỏi vào Ngân hàng câu hỏi">
          <div className="auth-row">
            <h2>
              {editId
                ? "Chỉnh sửa câu hỏi"
                : entryMode === "import"
                ? "Nhập từ tệp Word / PDF"
                : "Soạn từng câu"}
            </h2>
            {editId ? <span className="tag tag-warning">Đang sửa</span> : null}
          </div>

          <div className="segmented" role="tablist" aria-label="Chọn cách thêm câu hỏi">
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === "import"}
              className={`seg-btn ${entryMode === "import" ? "is-active" : ""}`}
              onClick={() => setEntryMode("import")}
            >
              Nhập từ tệp Word / PDF
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === "manual"}
              className={`seg-btn ${entryMode === "manual" ? "is-active" : ""}`}
              onClick={() => setEntryMode("manual")}
            >
              Soạn từng câu
            </button>
          </div>

          <div className="split-equal">
            <div className="field">
              <label className="field-label" htmlFor="bank-subject-select">
                {isSingleSubjectTeacher ? "Bộ môn phụ trách" : "Môn học THPT"}
              </label>
              {isSingleSubjectTeacher ? (
                <div id="bank-subject-select" className="well" style={{ padding: "8px 12px" }}>
                  <strong>Bộ môn phụ trách: {lockedSubject}</strong>
                </div>
              ) : (
                <select
                  id="bank-subject-select"
                  className="field-select"
                  value={selectedSub}
                  onChange={(e) => {
                    setSelectedSub(e.target.value);
                    if (modalSubjectError) setModalSubjectError("");
                  }}
                >
                  {isAdmin ? <option value="">Chọn môn học…</option> : null}
                  {allSubjectChoices.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="bank-grade-select">
                Khối lớp
              </label>
              <select
                id="bank-grade-select"
                className="field-select"
                value={gradeLevel}
                onChange={(e) => setGradeLevel(e.target.value)}
              >
                {GRADE_LEVELS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="bank-semester-select">
                Học kỳ
              </label>
              <select
                id="bank-semester-select"
                className="field-select"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
              >
                {SEMESTERS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isAdmin ? (
            <div className="field">
              <label className="field-label" htmlFor="bank-new-subject">
                Hoặc tạo tên môn / chuyên đề riêng (tùy chọn)
              </label>
              <input
                id="bank-new-subject"
                type="text"
                className="field-input"
                placeholder="Ví dụ: Chuyên đề Hàm số 12"
                value={newSub}
                onChange={(e) => {
                  setNewSub(e.target.value);
                  if (modalSubjectError) setModalSubjectError("");
                }}
              />
              <span className="field-help">
                Để trống nếu lưu vào môn học đã chọn.
              </span>
            </div>
          ) : null}

          {entryMode === "import" ? (
            <>
              <ExamUploadDropzone
                onFileSelected={(f) => handleBankFileSelected(f, false)}
                onFilesSelected={(files) => handleBankFileSelected(files, false)}
                onAiFileSelected={(f, opts) => handleBankFileSelected(f, true, opts)}
                onAiFilesSelected={(files) => handleBankFileSelected(files, true)}
                onCancelAi={cancelBankImport}
                backgroundSupported
                loadingMode={parsingImportMode}
                aiProgress={bankAiProgress}
                scannedPdfFile={scannedPdfFile}
                onSwitchToAi={(f) => handleBankFileSelected(f, true)}
                label="Kéo thả hoặc chọn một hoặc nhiều tệp đề thi Word / PDF"
                hint="Chọn nhiều tệp cùng lúc để gộp vào cùng một bản xem trước, kiểm tra đáp án và lưu một lần vào Ngân hàng câu hỏi."
              />
              {bankJob.status === "ready" && !previewModalOpen && previewQuestions.length > 0 ? (
                <div className="import-ready-banner" role="status">
                  <div>
                    <strong>
                      Có {previewQuestions.length} câu hỏi vừa quét xong từ "{previewFileName}"
                    </strong>
                    <p className="page-sub" style={{ margin: "2px 0 0" }}>
                      {bankJob.partial
                        ? bankJob.partial.message
                        : "Mở bảng xem trước để kiểm tra đáp án và lưu vào Ngân hàng câu hỏi."}
                    </p>
                  </div>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setPreviewModalOpen(true)}
                    >
                      Xem trước &amp; Lưu
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={clearBankJob}
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="segmented" role="tablist" aria-label="Chọn dạng thức câu hỏi">
                {QUESTION_TYPES.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    role="tab"
                    aria-selected={questionType === t.value}
                    className={`seg-btn ${questionType === t.value ? "is-active" : ""}`}
                    onClick={() => setQuestionType(t.value)}
                  >
                    {t.partLabel}
                  </button>
                ))}
              </div>

              <form className="stack-md" onSubmit={handleSave}>
                <div className="field">
                  <div className="auth-row">
                    <label className="field-label" htmlFor="bank-question-passage">
                      Đoạn văn / Ngữ liệu đọc hiểu (tùy chọn)
                    </label>
                    <RichTextToolbar
                      targetId="bank-question-passage"
                      ariaLabel="Định dạng chữ đoạn văn"
                      onApply={(nextVal) => setPassage(nextVal)}
                    />
                  </div>
                  <textarea
                    id="bank-question-passage"
                    className="field-textarea passage-textarea"
                    rows={4}
                    placeholder="Ví dụ: Đọc đoạn thông tin sau và trả lời câu hỏi…"
                    value={passage}
                    onChange={(e) => setPassage(e.target.value)}
                  />
                  {hasRichFormatting(passage) ? (
                    <div className="math-preview-box" aria-live="polite">
                      <span className="page-sub">Xem trước đoạn văn:</span>
                      <MathText text={passage} />
                    </div>
                  ) : null}
                </div>

                <div className="field">
                  <div className="auth-row">
                    <label className="field-label" htmlFor="bank-question-text">
                      {questionType === "true_false"
                        ? "Đề dẫn chung cho 4 mệnh đề Đúng / Sai"
                        : "Nội dung câu hỏi"}
                    </label>
                    <RichTextToolbar
                      targetId="bank-question-text"
                      ariaLabel="Định dạng chữ câu hỏi"
                      onApply={(nextVal) => setQText(nextVal)}
                    />
                  </div>
                  <textarea
                    id="bank-question-text"
                    className="field-textarea"
                    placeholder="Ví dụ: Cho hàm số $y = x^3 - 3x + 1$. Tìm giá trị cực đại của hàm số."
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    required
                  />
                  <span className="field-help">
                    Hỗ trợ LaTeX ($...$), in đậm (**chữ**), gạch chân (&lt;u&gt;chữ&lt;/u&gt;) hoặc bôi đen rồi bấm B / U / B+U.
                  </span>
                  {hasRichFormatting(qText) ? (
                    <div className="math-preview-box" aria-live="polite">
                      <span className="page-sub">Xem trước nội dung:</span>
                      <MathText text={qText} />
                    </div>
                  ) : null}
                </div>

                <div
                  className="question-image-editor"
                  tabIndex={0}
                  onPaste={async (e) => {
                    const imgFile = extractClipboardImage(e);
                    if (!imgFile) return;
                    e.preventDefault();
                    try {
                      const storageUrl = await uploadBankImageToStorage(imgFile);
                      setImageUrl(storageUrl);
                      toast.success("Đã đính kèm hình minh họa.");
                    } catch (err) {
                      toast.error(err?.message || "Không thể đính kèm hình minh họa. Kiểm tra kết nối và thử lại.");
                    }
                  }}
                >
                  <div className="question-image-actions">
                    <span className="field-label">Hình minh họa (bấm vào khung rồi nhấn Ctrl + V để dán)</span>
                    <div className="row-wrap">
                      <label className="btn btn-secondary btn-sm">
                        <UploadIcon size={15} />
                        <span>{imageUrl || svgCode ? "Thay hình minh họa" : "Chọn tệp ảnh"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                          hidden
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (!f) return;
                            try {
                              const storageUrl = await uploadBankImageToStorage(f);
                              setImageUrl(storageUrl);
                              toast.success("Đã đính kèm hình minh họa.");
                            } catch (err) {
                              toast.error(err?.message || "Không thể đính kèm hình minh họa. Kiểm tra kết nối và thử lại.");
                            }
                          }}
                        />
                      </label>
                      {imageUrl || svgCode ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setImageUrl("");
                            setSvgCode("");
                          }}
                        >
                          <TrashIcon size={15} />
                          <span>Xóa hình</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {imageNote ? (
                    <div className="image-note-hint">
                      <strong>Đề gốc có hình vẽ:</strong> {imageNote} — dán ảnh minh họa tại đây
                    </div>
                  ) : null}
                  <QuestionMedia
                    question={{ imageUrl, svgCode }}
                    alt="Xem trước hình minh họa câu hỏi"
                  />
                </div>

                {questionType === "short_answer" ? (
                  <div className="sa-sheet">
                    <div className="sa-boxes" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <span key={i} className={`sa-cell ${saPreviewChars[i] ? "is-filled" : ""}`}>
                          {saPreviewChars[i] || ""}
                        </span>
                      ))}
                    </div>
                    <div className="sa-input-wrap">
                      <label className="field-label" htmlFor="bank-sa-input">
                        Đáp số Phần III (tối đa 4 ký tự)
                      </label>
                      <input
                        id="bank-sa-input"
                        type="text"
                        inputMode="decimal"
                        className="field-input num"
                        placeholder="Ví dụ: -2,5"
                        value={shortAnswer}
                        onChange={(e) => setShortAnswer(sanitizeShortAnswer(e.target.value))}
                        required
                      />
                      <span className="field-help">
                        Chấp nhận dấu âm (-) ở đầu, dấu phẩy thập phân và chữ số.
                      </span>
                    </div>
                  </div>
                ) : questionType === "true_false" ? (
                  <div className="stack-sm">
                    <span className="field-label">
                      4 mệnh đề a, b, c, d và đáp án Đúng / Sai tương ứng
                    </span>
                    {opts.map((t, i) => {
                      const letter = ["a", "b", "c", "d"][i];
                      const isTrue = tfCorrects[i];
                      return (
                        <div key={letter} className="row-wrap">
                          <span className="option-keycap" aria-hidden="true">
                            {letter}
                          </span>
                          <input
                            type="text"
                            className="field-input"
                            style={{ flex: 1 }}
                            placeholder={`Ví dụ: Mệnh đề ${letter}`}
                            aria-label={`Mệnh đề ${letter}`}
                            value={t}
                            onChange={(e) => {
                              const n = [...opts];
                              n[i] = e.target.value;
                              setOpts(n);
                            }}
                            required
                          />
                          <button
                            type="button"
                            className={`tf-choice ${isTrue ? "is-true-selected" : "is-false-selected"}`}
                            onClick={() =>
                              setTfCorrects((prev) => prev.map((v, idx) => (idx === i ? !v : v)))
                            }
                          >
                            {isTrue ? "Đúng" : "Sai"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="stack-sm">
                    <span className="field-label">
                      4 phương án A, B, C, D (chọn chấm tròn ở đáp án đúng)
                    </span>
                    {opts.map((t, i) => {
                      const letter = String.fromCharCode(65 + i);
                      return (
                        <div key={letter} className="row-wrap">
                          <input
                            type="radio"
                            name="bank-correct-opt"
                            checked={correct === i}
                            onChange={() => setCorrect(i)}
                            aria-label={`Đặt phương án ${letter} là đáp án đúng`}
                          />
                          <span className="option-keycap" aria-hidden="true">
                            {letter}
                          </span>
                          <input
                            type="text"
                            className="field-input"
                            style={{ flex: 1 }}
                            placeholder={`Ví dụ: Phương án ${letter}`}
                            aria-label={`Phương án ${letter}`}
                            value={t}
                            onChange={(e) => {
                              const n = [...opts];
                              n[i] = e.target.value;
                              setOpts(n);
                            }}
                            required
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="row-wrap">
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    <SaveIcon size={16} />
                    <span>{saving ? "Đang lưu…" : editId ? "Cập nhật câu hỏi" : "Lưu câu hỏi"}</span>
                  </button>
                  {editId ? (
                    <button type="button" className="btn btn-secondary" onClick={resetForm}>
                      <XIcon size={16} />
                      <span>Hủy sửa</span>
                    </button>
                  ) : null}
                </div>
              </form>
            </>
          )}

          <ExamFileImportModal
            open={previewModalOpen}
            fileName={previewFileName}
            sourceFile={previewSourceFile}
            hasComplexMathType={previewComplexMathPdf}
            partialNotice={bankJob.partial}
            onSwitchToAi={(f) => handleBankFileSelected(f, true)}
            switchingToAi={parsingImportMode === "ai"}
            questions={previewQuestions}
            onChangeQuestions={setPreviewQuestions}
            onConfirm={handleConfirmBankImport}
            onCancel={() => {
              if (!savingImport) {
                clearBankJob();
                setModalValidationNotice("");
                setModalSubjectError("");
              }
            }}
            saving={savingImport}
            savingLabel={savingImportLabel}
            subject={selectedSub}
            subjectOptions={allSubjectChoices}
            lockedSubject={lockedSubject}
            onChangeSubject={
              isSingleSubjectTeacher
                ? undefined
                : (val) => {
                    setSelectedSub(val);
                    if (modalSubjectError) setModalSubjectError("");
                  }
            }
            newSubject={isAdmin ? newSub : ""}
            onChangeNewSubject={
              isAdmin
                ? (val) => {
                    setNewSub(val);
                    if (modalSubjectError) setModalSubjectError("");
                  }
                : undefined
            }
            gradeLevel={gradeLevel}
            onChangeGradeLevel={setGradeLevel}
            semester={semester}
            onChangeSemester={setSemester}
            onUploadImage={uploadBankImageToStorage}
            focusMissingSignal={modalFocusMissingSignal}
            validationNotice={modalValidationNotice}
            subjectError={modalSubjectError}
            confirmLabel={
              targetSubjectLabel
                ? `Lưu vào ngân hàng môn ${targetSubjectLabel}`
                : "Lưu vào Ngân hàng câu hỏi"
            }
          />
        </section>
        ) : null}

        {/* CỘT PHẢI: DANH SÁCH CÂU HỎI ĐÃ LƯU */}
        <section className="surface-card stack-md" aria-label="Danh sách câu hỏi đã lưu">
          <div className="auth-row">
            <h2>{selectedSub ? `Ngân hàng câu hỏi môn ${selectedSub}` : "Danh sách câu hỏi"}</h2>
            <span className="tag num">{filteredQuestions.length} câu</span>
          </div>

          {isReadOnly ? (
            <div className="filter-bar">
              <label className="row-wrap">
                <span className="field-label">Môn học:</span>
                <select
                  className="field-select"
                  style={{ width: "auto", minWidth: "180px" }}
                  aria-label="Chọn môn học để xem câu hỏi"
                  value={selectedSub}
                  onChange={(e) => setSelectedSub(e.target.value)}
                >
                  <option value="">Chọn môn học…</option>
                  {allSubjectChoices.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>

              <div className="segmented" role="group" aria-label="Lọc theo khối lớp">
                <button
                  type="button"
                  className={`seg-btn ${listGradeFilter === "all" ? "is-active" : ""}`}
                  onClick={() => setListGradeFilter("all")}
                >
                  Tất cả khối
                </button>
                {GRADE_LEVELS.map((g) => (
                  <button
                    key={g.value}
                    type="button"
                    className={`seg-btn ${listGradeFilter === g.value ? "is-active" : ""}`}
                    onClick={() => setListGradeFilter(g.value)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {selectedSub && questions.length > 0 ? (
            <div className="stack-sm">
              <div className="field-control">
                <span className="field-leading-icon">
                  <SearchIcon size={18} />
                </span>
                <input
                  type="search"
                  aria-label="Tìm câu hỏi trong Ngân hàng câu hỏi"
                  className="field-input has-leading-icon"
                  placeholder="Tìm nội dung câu hỏi…"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </div>

              <div className="row-wrap" style={{ justifyContent: "space-between", gap: "8px" }}>
                <div className="segmented" role="group" aria-label="Lọc theo phần">
                  <button
                    type="button"
                    className={`seg-btn ${listTypeFilter === "all" ? "is-active" : ""}`}
                    onClick={() => setListTypeFilter("all")}
                  >
                    Tất cả
                  </button>
                  {QUESTION_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      className={`seg-btn ${listTypeFilter === t.value ? "is-active" : ""}`}
                      onClick={() => setListTypeFilter(t.value)}
                    >
                      {t.partLabel}
                    </button>
                  ))}
                </div>

                <div className="segmented" role="group" aria-label="Lọc theo học kỳ">
                  <button
                    type="button"
                    className={`seg-btn ${listSemesterFilter === "all" ? "is-active" : ""}`}
                    onClick={() => setListSemesterFilter("all")}
                  >
                    Cả 2 kỳ
                  </button>
                  {SEMESTERS.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={`seg-btn ${listSemesterFilter === s.value ? "is-active" : ""}`}
                      onClick={() => setListSemesterFilter(s.value)}
                    >
                      {s.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {!selectedSub ? (
            <EmptyState
              icon={<DatabaseIcon size={24} />}
              title="Chưa chọn môn học"
              description={
                isReadOnly
                  ? "Chọn môn học ở bộ lọc phía trên để xem danh sách câu hỏi trong ngân hàng."
                  : "Chọn môn học ở khung bên trái, nhập từ tệp Word / PDF hoặc nhấn Nạp bộ câu hỏi mẫu 2018."
              }
            />
          ) : loadingQs ? (
            <TableSkeleton rows={4} cols={2} />
          ) : filteredQuestions.length === 0 ? (
            <EmptyState
              icon={<DatabaseIcon size={24} />}
              title="Chưa có câu hỏi phù hợp"
              description={
                isReadOnly
                  ? "Môn học hoặc bộ lọc hiện tại chưa có câu hỏi nào."
                  : "Nhập từ tệp Word / PDF, soạn câu hỏi mới hoặc đổi bộ lọc phần thi."
              }
            />
          ) : (
            <div className="scroll-box ruled-list">
              {filteredQuestions.map((q, idx) => {
                const meta = getQuestionTypeMeta(q.question_type);
                return (
                  <article key={q.id} className="ruled-item stack-sm">
                    <div className="question-head">
                      <div className="stack-sm">
                        <div className="row-wrap">
                          <span className="tag tag-accent">{meta.partLabel}</span>
                          <span className="tag">{getGradeLabel(q.grade_level)}</span>
                          {q.semester ? (
                            <span className="tag">
                              {getSemesterLabel(q.semester, { short: true })}
                            </span>
                          ) : null}
                          {q.passage && String(q.passage).trim() ? (
                            <span className="tag">Đọc hiểu</span>
                          ) : null}
                          {questionNeedsImage(q) ? (
                            <span className="tag tag-warning">Cần bổ sung hình</span>
                          ) : null}
                        </div>
                        <div className="question-prompt">
                          <strong className="num">Câu {idx + 1}:</strong>{" "}
                          <MathText text={stripLeadingQuestionPrefix(q.text)} />
                        </div>
                      </div>
                      {!isReadOnly ? (
                        <div className="row-wrap">
                          <button
                            type="button"
                            className="btn-icon"
                            onClick={() => startEdit(q)}
                            aria-label={`Sửa câu ${idx + 1}`}
                          >
                            <EditIcon size={16} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon"
                            onClick={() => handleDeleteQuestion(q.id)}
                            aria-label={`Xóa câu ${idx + 1}`}
                          >
                            <TrashIcon size={16} />
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {isReadOnly && q.passage && String(q.passage).trim() ? (
                      <div className="well stack-xs">
                        <span className="field-label">Đoạn văn / Ngữ liệu đọc hiểu</span>
                        <div style={{ whiteSpace: "pre-wrap" }}>
                          <MathText text={q.passage} />
                        </div>
                      </div>
                    ) : null}

                    <QuestionMedia question={q} alt={`Hình minh họa Câu ${idx + 1}`} />

                    {q.question_type === "short_answer" ? (
                      <div className="row-wrap">
                        <span className="page-sub">Đáp số đúng:</span>
                        <span className="tag tag-success num">{q.short_answer}</span>
                      </div>
                    ) : q.question_type === "true_false" ? (
                      <div className="stack-sm">
                        {(q.options || []).map((o) => (
                          <div key={o.id || o.code} className="auth-row">
                            <span className="page-sub">
                              <strong>{o.code})</strong> <MathText text={o.text} />
                            </span>
                            <span className={`tag ${o.is_correct ? "tag-success" : "tag-danger"}`}>
                              {o.is_correct ? "Đúng" : "Sai"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="split-equal">
                        {(q.options || []).map((o) => (
                          <div
                            key={o.id || o.code}
                            className={`row-wrap ${o.is_correct ? "tag tag-success" : "page-sub"}`}
                          >
                            {o.is_correct ? <CheckCircleIcon size={14} /> : null}
                            <span>
                              <strong>{o.code}.</strong> <MathText text={o.text} />
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
