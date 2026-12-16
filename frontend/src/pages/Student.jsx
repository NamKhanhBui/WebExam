import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  listMySubmissions,
  getSubmissionReview,
  getExamForStudent,
  getExamDraft,
  saveExamDraft,
  submitExamAndGrade,
  verifyExamSession
} from "../services/firebaseApi";
import {
  isStudentEligibleForExam,
  normalizeClassCode,
  normalizeTargetClasses,
  parseIsoTimestampMs,
  formatSessionDateTimeVi,
  validateExamSessionAccess
} from "../../api/_examLogic.js";
import {
  SearchIcon,
  StarIcon,
  ClockIcon,
  FileEditIcon,
  DownloadIcon,
  RefreshCwIcon,
  EyeIcon,
  XIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FlagIcon,
  CheckCircleIcon,
  XCircleIcon,
  GridIcon,
  SendIcon,
  BookOpenIcon,
  ShieldIcon,
  PinIcon
} from "../components/Icons";
import {
  useFeedback,
  EmptyState,
  ErrorState,
  CardGridSkeleton,
  TableSkeleton
} from "../components/Feedback";
import { MathText } from "../components/MathText";
import { stripLeadingQuestionPrefix } from "../utils/pdfAiChunking";
import { QuestionMedia } from "../components/QuestionMedia";
import { EnglishReadingPane } from "../components/EnglishReadingPane";
import {
  DEFAULT_SPLIT_RATIO,
  isEnglishExam,
  extractPassageGroups,
  findPassageGroupForQuestion,
  resolveDisplayedPassageGroup,
  resolveAutoSplitReading,
  clampSplitRatio,
  shuffleSectionQuestions
} from "../utils/englishReadingLayout";
import {
  useExamProctor,
  safeExitFullscreen,
  supportsFullscreen
} from "../hooks/useExamProctor";
import {
  GRADE_LEVELS,
  normalizeGradeLevel,
  getGradeLabel,
  getSemesterLabel,
  QUESTION_TYPES,
  getQuestionTypeMeta,
  sanitizeShortAnswer,
  isValidShortAnswerFormat,
  getQuestionProgressState
} from "../constants/thpt2018";

function structureText(exam) {
  const parts = [];
  if (Number(exam.mc_count) > 0) parts.push(`P.I: ${exam.mc_count} câu`);
  if (Number(exam.tf_count) > 0) parts.push(`P.II: ${exam.tf_count} câu`);
  if (Number(exam.sa_count) > 0) parts.push(`P.III: ${exam.sa_count} câu`);
  return parts.length ? parts.join(", ") : `${exam.total_questions || 0} câu`;
}

// --- 1. DANH SÁCH ĐỀ THI THEO KHỐI & MÔN ---
export function StudentDashboard({
  token,
  exams = [],
  examsLoading = false,
  examsError = "",
  onRetryExams,
  onTakeExam
}) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [favOnly, setFavOnly] = useState(false);
  const [attemptsByExam, setAttemptsByExam] = useState({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pinModalExam, setPinModalExam] = useState(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [favorites, setFavorites] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("favExams") || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    listMySubmissions(user.id)
      .then((rows) => {
        const counts = {};
        (rows || []).forEach((sub) => {
          if (sub.exam_id) counts[sub.exam_id] = (counts[sub.exam_id] || 0) + 1;
        });
        setAttemptsByExam(counts);
      })
      .catch((err) => console.error("Lỗi lấy thống kê:", err));
  }, [user?.id, token]);

  const attemptedIds = new Set(Object.keys(attemptsByExam));
  const studentClassCode = normalizeClassCode(user?.class_name);
  const hasClassTargetedExams = exams.some(
    (e) => normalizeTargetClasses(e.target_classes).length > 0
  );
  const eligibleExams = exams.filter((e) => isStudentEligibleForExam(e, user?.class_name));

  const getExamSessionState = (exam) => {
    const startMs = parseIsoTimestampMs(exam.start_at);
    const endMs = parseIsoTimestampMs(exam.end_at);
    const maxAttempts = Math.max(0, Math.floor(Number(exam.max_attempts) || 0));
    const usedAttempts = attemptsByExam[exam.id] || 0;

    if (startMs !== null && nowMs < startMs) {
      return {
        status: "not_started",
        canEnter: false,
        badgeClass: "tag-warning",
        badgeText: `Mở lúc ${formatSessionDateTimeVi(exam.start_at)}`,
        buttonText: "Ca thi chưa bắt đầu",
        usedAttempts,
        maxAttempts
      };
    }
    if (endMs !== null && nowMs > endMs) {
      return {
        status: "closed",
        canEnter: false,
        badgeClass: "tag-danger",
        badgeText: "Đã đóng ca thi",
        buttonText: "Đã đóng ca thi",
        usedAttempts,
        maxAttempts
      };
    }
    if (maxAttempts > 0 && usedAttempts >= maxAttempts) {
      return {
        status: "exhausted",
        canEnter: false,
        badgeClass: "tag-success",
        badgeText: `Đã làm ${usedAttempts}/${maxAttempts} lượt`,
        buttonText: `Đã hoàn thành (${usedAttempts}/${maxAttempts} lượt)`,
        usedAttempts,
        maxAttempts
      };
    }
    return {
      status: "open",
      canEnter: true,
      badgeClass: "tag-success",
      badgeText: "Đang mở thi",
      buttonText: usedAttempts > 0 ? "Làm lại đề" : "Bắt đầu làm bài",
      usedAttempts,
      maxAttempts
    };
  };

  const handleEnterExam = (exam) => {
    if (exam.has_access_code) {
      setPinModalExam(exam);
      setPinInput("");
      setPinError("");
      return;
    }
    onTakeExam(exam.id);
  };

  const handleConfirmPin = async (e) => {
    e.preventDefault();
    if (!pinModalExam) return;
    const cleanPin = pinInput.replace(/\s+/g, "").trim();
    if (!cleanPin) {
      setPinError("Nhập Mã PIN phòng thi do giám thị cung cấp.");
      return;
    }
    setVerifyingPin(true);
    setPinError("");
    try {
      await verifyExamSession({ exam_id: pinModalExam.id, access_code: cleanPin });
      try {
        sessionStorage.setItem(`webexam_pin_${pinModalExam.id}`, cleanPin);
      } catch {
        // ignore storage restrictions
      }
      const targetId = pinModalExam.id;
      setPinModalExam(null);
      setPinInput("");
      onTakeExam(targetId);
    } catch (err) {
      setPinError(
        err?.message ||
          "Mã PIN phòng thi chưa đúng. Kiểm tra lại mã do giám thị cung cấp rồi nhập lại."
      );
    } finally {
      setVerifyingPin(false);
    }
  };

  const toggleFavorite = (examId) => {
    setFavorites((prev) => {
      const next = prev.includes(examId) ? prev.filter((id) => id !== examId) : [...prev, examId];
      try {
        localStorage.setItem("favExams", JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const subjects = Array.from(new Set(eligibleExams.map((e) => e.subject).filter(Boolean))).sort();

  const filteredExams = eligibleExams.filter((e) => {
    if (favOnly && !favorites.includes(e.id)) return false;
    if (gradeFilter !== "all" && normalizeGradeLevel(e.grade_level) !== gradeFilter) return false;
    if (subjectFilter !== "all" && e.subject !== subjectFilter) return false;
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) return true;
    return (
      (e.title && e.title.toLowerCase().includes(keyword)) ||
      (e.subject && e.subject.toLowerCase().includes(keyword))
    );
  });

  const hasFilter = searchQuery || gradeFilter !== "all" || subjectFilter !== "all" || favOnly;

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Phòng luyện đề THPT</h1>
          <p className="page-sub">
            Chọn đề theo khối lớp và môn học. Mỗi đề gồm tối đa 3 phần theo cấu trúc GDPT 2018.
          </p>
        </div>
      </div>

      <section aria-label="Tiến độ luyện đề" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Đề đang mở</span>
          <strong className="stat-value">{examsLoading ? "…" : eligibleExams.length}</strong>
          <span className="stat-note">
            {studentClassCode ? `Phù hợp với lớp ${studentClassCode}` : "Tất cả các khối"}
          </span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Đề đã làm</span>
          <strong className="stat-value">{attemptedIds.size}</strong>
          <span className="stat-note">Đã nộp ít nhất 1 lần</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Đề đánh dấu</span>
          <strong className="stat-value">{favorites.length}</strong>
          <span className="stat-note">Lưu trên trình duyệt này</span>
        </div>
      </section>

      {hasClassTargetedExams && !studentClassCode ? (
        <div className="well auth-row" role="status">
          <span className="page-sub">
            Một số đề kiểm tra chỉ hiển thị theo lớp học.{" "}
            <Link to="/student/profile" className="link-inline">
              Cập nhật lớp trong Hồ sơ học sinh
            </Link>{" "}
            để nhìn thấy đầy đủ đề của lớp bạn.
          </span>
        </div>
      ) : null}

      <div className="filter-bar">
        <div className="field-control filter-bar-search">
          <span className="field-leading-icon">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            aria-label="Tìm đề theo tên hoặc môn học"
            placeholder="Tìm tên đề hoặc môn học…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="field-input has-leading-icon has-trailing-btn"
          />
          {searchQuery ? (
            <button
              type="button"
              className="btn-icon field-trailing-btn"
              onClick={() => setSearchQuery("")}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <XIcon size={16} />
            </button>
          ) : null}
        </div>

        <select
          className="field-select"
          style={{ width: "auto" }}
          aria-label="Lọc theo môn học"
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
        >
          <option value="all">Tất cả môn</option>
          {subjects.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <button
          type="button"
          className={`btn ${favOnly ? "btn-primary" : "btn-secondary"}`}
          aria-pressed={favOnly}
          onClick={() => setFavOnly((v) => !v)}
        >
          <StarIcon size={16} filled={favOnly} />
          <span>Đã đánh dấu</span>
        </button>
      </div>

      <div className="segmented" role="group" aria-label="Lọc theo khối lớp">
        <button
          type="button"
          className={`seg-btn ${gradeFilter === "all" ? "is-active" : ""}`}
          aria-pressed={gradeFilter === "all"}
          onClick={() => setGradeFilter("all")}
        >
          Tất cả khối
        </button>
        {GRADE_LEVELS.map((g) => (
          <button
            key={g.value}
            type="button"
            className={`seg-btn ${gradeFilter === g.value ? "is-active" : ""}`}
            aria-pressed={gradeFilter === g.value}
            onClick={() => setGradeFilter(g.value)}
          >
            {g.label}
          </button>
        ))}
      </div>

      {examsLoading ? (
        <CardGridSkeleton count={6} />
      ) : examsError ? (
        <ErrorState title="Không thể tải danh sách đề" message={examsError} onRetry={onRetryExams} />
      ) : filteredExams.length > 0 ? (
        <div className="exam-grid">
          {filteredExams.map((exam) => {
            const isFav = favorites.includes(exam.id);
            const session = getExamSessionState(exam);
            const showStatusBadge =
              session.status !== "open" ||
              exam.exam_mode === "official" ||
              Boolean(exam.start_at || exam.end_at);
            return (
              <article key={exam.id} className="surface-card exam-item">
                <div>
                  <div className="exam-item-top">
                    <div className="row-wrap">
                      <span className="tag tag-accent">{getGradeLabel(exam.grade_level)}</span>
                      {exam.semester ? (
                        <span className="tag">{getSemesterLabel(exam.semester, { short: true })}</span>
                      ) : null}
                      <span className="tag">{exam.subject || "Toán"}</span>
                      {showStatusBadge ? (
                        <span className={`tag ${session.badgeClass} num`}>{session.badgeText}</span>
                      ) : null}
                      {exam.has_access_code ? (
                        <span className="tag tag-warning">Yêu cầu mã PIN</span>
                      ) : null}
                      {exam.anti_cheat_enabled ? (
                        <span className="tag tag-warning">Giám sát thi</span>
                      ) : null}
                      {session.status === "open" && session.usedAttempts > 0 ? (
                        <span className="tag tag-success num">
                          {session.maxAttempts > 0
                            ? `Đã làm ${session.usedAttempts}/${session.maxAttempts} lượt`
                            : "Đã làm"}
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={`btn-icon fav-btn ${isFav ? "is-fav" : ""}`}
                      onClick={() => toggleFavorite(exam.id)}
                      aria-pressed={isFav}
                      aria-label={isFav ? "Bỏ đánh dấu đề" : "Đánh dấu đề"}
                    >
                      <StarIcon size={18} filled={isFav} />
                    </button>
                  </div>
                  <h2 className="exam-item-title">{exam.title}</h2>
                  <div className="exam-item-meta">
                    <ClockIcon size={15} />
                    <span>{exam.duration} phút</span>
                  </div>
                  <p className="page-sub num">{structureText(exam)}</p>
                  {exam.end_at && session.status === "open" ? (
                    <p className="page-sub num">
                      Đóng ca thi: {formatSessionDateTimeVi(exam.end_at)}
                    </p>
                  ) : null}
                </div>

                <button
                  type="button"
                  className="btn btn-secondary btn-block"
                  disabled={!session.canEnter}
                  onClick={() => handleEnterExam(exam)}
                >
                  <FileEditIcon size={16} />
                  <span>{session.buttonText}</span>
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<BookOpenIcon size={24} />}
          title="Không có đề phù hợp"
          description={
            hasFilter
              ? "Thử chọn khối khác, đổi môn học hoặc xóa từ khóa tìm kiếm."
              : "Giáo viên bộ môn chưa mở đề kiểm tra nào."
          }
          action={
            hasFilter ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery("");
                  setGradeFilter("all");
                  setSubjectFilter("all");
                  setFavOnly(false);
                }}
              >
                Xóa bộ lọc
              </button>
            ) : null
          }
        />
      )}

      {pinModalExam ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !verifyingPin) setPinModalExam(null);
          }}
        >
          <div className="modal-panel modal-panel-sm">
            <div className="modal-head">
              <div>
                <h2 id="pin-dialog-title">Nhập Mã PIN phòng thi</h2>
                <p className="page-sub">{pinModalExam.title}</p>
              </div>
              <button
                type="button"
                className="btn-icon"
                aria-label="Đóng hộp thoại Mã PIN"
                disabled={verifyingPin}
                onClick={() => setPinModalExam(null)}
              >
                <XIcon size={16} />
              </button>
            </div>
            <form className="modal-scroll stack-md" onSubmit={handleConfirmPin} noValidate>
              <div className="field">
                <label className="field-label" htmlFor="student-pin-input">
                  Mã PIN phòng thi
                </label>
                <input
                  id="student-pin-input"
                  type="text"
                  autoFocus
                  autoComplete="off"
                  className="field-input num"
                  placeholder="Ví dụ: 2468"
                  value={pinInput}
                  disabled={verifyingPin}
                  aria-invalid={pinError ? "true" : undefined}
                  onChange={(e) => {
                    setPinInput(e.target.value);
                    if (pinError) setPinError("");
                  }}
                />
                {pinError ? (
                  <div className="field-error" role="alert">
                    {pinError}
                  </div>
                ) : (
                  <span className="field-help">Nhập mã do giám thị hoặc giáo viên bộ môn cung cấp.</span>
                )}
              </div>
              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={verifyingPin}
                  onClick={() => setPinModalExam(null)}
                >
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary" disabled={verifyingPin}>
                  {verifyingPin ? "Đang xác thực…" : "Vào phòng thi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// --- 2. LỊCH SỬ THI ---
export function StudentHistory({ token, exams = [], onTakeExam }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const [error, setError] = useState("");
  const [reviewId, setReviewId] = useState(null);
  const { toast } = useFeedback();

  const loadHistory = () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    listMySubmissions(user.id)
      .then((rows) => {
        setHistory(Array.isArray(rows) ? rows : []);
      })
      .catch(() => setError("Không thể tải bảng điểm. Kiểm tra kết nối và thử lại."))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadHistory();
  }, [user?.id, token]);

  const examOf = (id) => exams.find((e) => e.id === id);

  const downloadCSV = () => {
    if (history.length === 0) {
      toast.warning("Chưa có kết quả để xuất tệp CSV.");
      return;
    }
    const rows = [["de_thi", "khoi", "mon", "thoi_gian_nop", "diem"]];
    history.forEach((h) => {
      const ex = examOf(h.exam_id);
      rows.push([
        ex?.title || "Đề đã gỡ",
        ex ? getGradeLabel(ex.grade_level) : "",
        ex?.subject || "",
        new Date(h.created_at).toLocaleString("vi-VN"),
        h.score ?? ""
      ]);
    });
    const csv = rows
      .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bang_diem_ca_nhan.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const latestSub = history
    .slice()
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
  const latestExam = latestSub ? examOf(latestSub.exam_id) : null;
  const latestAttemptCount = latestSub
    ? history.filter((h) => h.exam_id === latestSub.exam_id).length
    : 0;
  const latestMaxAttempts = Math.max(0, Math.floor(Number(latestExam?.max_attempts) || 0));
  const latestEndMs = parseIsoTimestampMs(latestExam?.end_at);
  const latestStartMs = parseIsoTimestampMs(latestExam?.start_at);
  const nowCheckMs = Date.now();
  const canRetakeLatest = Boolean(
    latestSub &&
      latestExam &&
      !latestExam.has_access_code &&
      (latestMaxAttempts === 0 || latestAttemptCount < latestMaxAttempts) &&
      (latestEndMs === null || nowCheckMs <= latestEndMs) &&
      (latestStartMs === null || nowCheckMs >= latestStartMs)
  );

  const handleRetakeLatest = () => {
    if (!latestSub || !onTakeExam) {
      toast.info("Chưa có bài làm nào gần đây.");
      return;
    }
    if (!canRetakeLatest) {
      toast.info("Đề thi gần nhất đã hết lượt làm bài, yêu cầu Mã PIN phòng thi hoặc đã đóng ca thi.");
      return;
    }
    onTakeExam(latestSub.exam_id);
  };

  const scored = history.filter((h) => typeof h.score === "number" || !isNaN(Number(h.score)));
  const avg =
    scored.length > 0
      ? (scored.reduce((s, h) => s + Number(h.score || 0), 0) / scored.length).toFixed(2)
      : "—";

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Lịch sử thi</h1>
          <p className="page-sub">
            Điểm quy đổi thang 10 theo cách tính GDPT 2018. Mở từng bài để xem đáp án từng phần.
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={loadHistory}>
            <RefreshCwIcon size={16} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={downloadCSV}
            disabled={history.length === 0}
          >
            <DownloadIcon size={16} />
            <span>Tải CSV</span>
          </button>
          {onTakeExam ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleRetakeLatest}
              disabled={!canRetakeLatest}
            >
              <FileEditIcon size={16} />
              <span>Làm lại đề gần nhất</span>
            </button>
          ) : null}
        </div>
      </div>

      {!loading && !error && history.length > 0 ? (
        <section aria-label="Tổng hợp điểm" className="stat-strip">
          <div className="stat-cell">
            <span className="stat-label">Số lượt đã nộp</span>
            <strong className="stat-value">{history.length}</strong>
          </div>
          <div className="stat-cell">
            <span className="stat-label">Điểm trung bình</span>
            <strong className="stat-value">{avg}</strong>
            <span className="stat-note">Thang điểm 10</span>
          </div>
        </section>
      ) : null}

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadHistory} />
      ) : history.length === 0 ? (
        <EmptyState
          icon={<BookOpenIcon size={24} />}
          title="Chưa có bài thi nào"
          description="Sau khi nộp bài, điểm và đáp án từng phần sẽ hiện tại đây."
        />
      ) : (
        <div className="surface-card table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Đề thi</th>
                <th>Khối & Môn</th>
                <th>Thời gian nộp</th>
                <th>Điểm</th>
                <th className="cell-end">Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => {
                const ex = examOf(h.exam_id);
                const hasScore = h.score !== null && h.score !== undefined;
                return (
                  <tr key={h.id}>
                    <td>
                      <strong>{ex?.title || h.title || "Đề thi đã gỡ"}</strong>
                      {h.answers_locked ? (
                        <div className="page-sub">
                          {h.show_answers_mode === "after_close" && h.exam_end_at
                            ? `Đáp án và lời giải mở sau ${formatSessionDateTimeVi(h.exam_end_at)}.`
                            : "Đề thi này chỉ công bố điểm số."}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {ex ? (
                        <div className="row-wrap">
                          <span className="tag tag-accent">{getGradeLabel(ex.grade_level)}</span>
                          <span className="tag">{ex.subject}</span>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="cell-num">{new Date(h.created_at).toLocaleString("vi-VN")}</td>
                    <td className="cell-num">
                      {hasScore ? (
                        <span className="tag tag-success">{h.score} điểm</span>
                      ) : (
                        <span className="tag tag-warning">Đang chấm…</span>
                      )}
                    </td>
                    <td className="cell-end">
                      {hasScore ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setReviewId(h.id)}
                        >
                          <EyeIcon size={15} />
                          <span>Xem bài làm</span>
                        </button>
                      ) : (
                        <span className="page-sub">Đang xử lý</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {reviewId ? (
        <ExamReview token={token} submissionId={reviewId} onClose={() => setReviewId(null)} />
      ) : null}
    </div>
  );
}

// --- 3. XEM LẠI BÀI LÀM THEO 3 PHẦN ---
function fmtPts(n) {
  return String(Math.round(Number(n || 0) * 100) / 100).replace(".", ",");
}

function ReviewQuestion({ q, index, answersLocked = false }) {
  const statusTag = answersLocked ? (
    <span className="tag num">
      {fmtPts(q.earnedPoints)}/{fmtPts(q.maxPoints)} điểm
    </span>
  ) : q.isCorrect ? (
    <span className="tag tag-success">
      <CheckCircleIcon size={14} />
      <span>Đúng</span>
    </span>
  ) : q.earnedPoints > 0 ? (
    <span className="tag tag-warning">Đúng một phần</span>
  ) : (
    <span className="tag tag-danger">
      <XCircleIcon size={14} />
      <span>{q.question_type === "true_false" || q.studentChoice ? "Chưa đúng" : "Bỏ trống"}</span>
    </span>
  );

  return (
    <section className="surface-card stack-sm">
      <div className="question-head">
        <div>
          <div className="question-number">
            <span>Câu {index + 1}</span>
            <span className="tag num">
              {fmtPts(q.earnedPoints)}/{fmtPts(q.maxPoints)} điểm
            </span>
          </div>
          <div className="question-prompt">
            <MathText text={stripLeadingQuestionPrefix(q.text)} />
          </div>
          <QuestionMedia question={q} alt={`Hình minh họa Câu ${index + 1}`} />
        </div>
        {statusTag}
      </div>

      {q.question_type === "true_false" ? (
        <div className="tf-list">
          {(q.statements || []).map((s) => (
            <div key={s.code} className="tf-row">
              <div className="tf-statement">
                <span className="option-keycap">{s.code}</span>
                <span className="option-text">
                  <MathText text={s.text} />
                </span>
              </div>
              <div className="tf-controls">
                <span
                  className={`tag ${
                    answersLocked ? "" : s.isMatch ? "tag-success" : "tag-danger"
                  }`}
                >
                  Bạn chọn: {s.studentValue === null ? "Bỏ trống" : s.studentValue ? "Đúng" : "Sai"}
                </span>
                {!answersLocked ? (
                  <span className="tag">Đáp án: {s.correctValue ? "Đúng" : "Sai"}</span>
                ) : null}
              </div>
            </div>
          ))}
          {!answersLocked ? (
            <div className="tf-row">
              <span className="page-sub num">
                Đúng {q.matchedCount}/{q.totalStatements} ý
              </span>
            </div>
          ) : null}
        </div>
      ) : q.question_type === "short_answer" ? (
        <div className="sa-sheet">
          <div className="stack-sm">
            <span className="field-label">Đáp số của bạn</span>
            <span
              className={`tag ${
                answersLocked ? "" : q.isCorrect ? "tag-success" : "tag-danger"
              } num`}
            >
              {q.studentChoice || "Bỏ trống"}
            </span>
          </div>
          {!answersLocked ? (
            <div className="stack-sm">
              <span className="field-label">Đáp số đúng</span>
              <span className="tag tag-success num">{q.correctChoice || "—"}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="option-stack">
          {(q.options || []).map((opt) => {
            const isCorrectOpt = !answersLocked && opt.code === q.correctChoice;
            const isChosenWrong = !answersLocked && opt.code === q.studentChoice && !q.isCorrect;
            return (
              <div
                key={opt.code}
                className={`option-row option-review ${
                  isCorrectOpt ? "is-correct" : isChosenWrong ? "is-wrong" : ""
                }`}
              >
                <span className="option-keycap">{opt.code}</span>
                <span className="option-text">
                  <MathText text={opt.text} />
                </span>
                {opt.code === q.studentChoice ? (
                  <span className="tag tag-accent mt-auto">Bạn chọn</span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {!answersLocked && q.explanation ? (
        <div className="math-preview-box">
          <strong>Lời giải chi tiết</strong>
          <MathText text={q.explanation} />
        </div>
      ) : null}
    </section>
  );
}

export function ExamReview({ token, submissionId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    getSubmissionReview(submissionId)
      .then((r) => setData(r))
      .catch(() => setError("Không thể tải chi tiết bài làm."));
  }, [submissionId]);

  const items = data?.review || [];
  const sections = QUESTION_TYPES.map((t) => ({
    ...t,
    items: items.filter((q) => (q.question_type || "multiple_choice") === t.value),
    stats: data?.breakdown?.[t.value]
  })).filter((s) => s.items.length > 0);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <div>
            <h2 id="review-dialog-title">{data ? data.title : "Đang tải bài làm…"}</h2>
            {data ? (
              <p className="page-sub num">
                {getGradeLabel(data.grade_level)}, {data.subject}. Điểm: {fmtPts(data.score)}/10 (điểm
                thô {fmtPts(data.raw_earned)}/{fmtPts(data.raw_max)})
                {data.violation_count > 0
                  ? ` · Vi phạm quy chế: ${data.violation_count} lần${
                      data.auto_submitted_reason === "violation_limit" || data.disqualified
                        ? " (hủy bài · 0 điểm)"
                        : Number(data.penalty_percent) > 0
                        ? ` (trừ ${data.penalty_percent}% điểm)`
                        : data.violation_count === 1
                        ? " (trừ 25% điểm)"
                        : data.violation_count === 2
                        ? " (trừ 50% điểm)"
                        : ""
                    }`
                  : ""}
              </p>
            ) : null}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            <XIcon size={16} />
            <span>Đóng</span>
          </button>
        </div>

        <div className="modal-scroll">
          {error ? (
            <ErrorState message={error} onRetry={onClose} />
          ) : !data ? (
            <TableSkeleton rows={4} cols={2} />
          ) : (
            <>
              {data.answers_locked ? (
                <div className="well stack-sm" role="status" style={{ marginBottom: "12px" }}>
                  <strong>Đáp án và lời giải đang tạm khóa</strong>
                  <p className="page-sub">
                    {data.show_answers_mode === "after_close" && data.exam_end_at
                      ? `Đáp án và lời giải mở sau ${formatSessionDateTimeVi(data.exam_end_at)}.`
                      : "Đề thi này chỉ công bố điểm số và không mở đáp án chi tiết."}
                  </p>
                </div>
              ) : null}
              {sections.map((sec) => (
              <div key={sec.value} className="stack-md">
                <div className="section-banner">
                  <strong className="section-banner-title">{sec.sectionTitle}</strong>
                  {sec.stats ? (
                    <span className="section-banner-guide num">
                      Đạt {fmtPts(sec.stats.earned)}/{fmtPts(sec.stats.max)} điểm
                    </span>
                  ) : null}
                </div>
                {sec.items.map((q, i) => {
                  const passageText = String(q.passage || "").trim();
                  const prevPassage = i > 0 ? String(sec.items[i - 1]?.passage || "").trim() : "";
                  const showPassage = Boolean(passageText) && passageText !== prevPassage;
                  let groupEnd = i;
                  if (showPassage) {
                    while (
                      groupEnd + 1 < sec.items.length &&
                      String(sec.items[groupEnd + 1]?.passage || "").trim() === passageText
                    ) {
                      groupEnd += 1;
                    }
                  }
                  return (
                    <React.Fragment key={q.id}>
                      {showPassage ? (
                        <section className="passage-box" aria-label="Đoạn văn đọc hiểu">
                          <div className="passage-box-head">
                            <span className="tag tag-accent">Đoạn văn / Ngữ liệu đọc hiểu</span>
                            <span className="page-sub num">
                              {groupEnd > i
                                ? `Đoạn văn áp dụng cho Câu ${i + 1} – Câu ${groupEnd + 1}`
                                : `Đoạn văn áp dụng cho Câu ${i + 1}`}
                            </span>
                          </div>
                          <div className="passage-box-body">
                            <MathText text={passageText} />
                          </div>
                        </section>
                      ) : null}
                      <ReviewQuestion
                        q={q}
                        index={i}
                        answersLocked={Boolean(data.answers_locked)}
                      />
                    </React.Fragment>
                  );
                })}
              </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// --- 4. PHÒNG THI 3 PHẦN (EXAM TAKE) ---
function ShortAnswerSheet({ value, onChange, qNumber, disabled = false }) {
  const chars = String(value || "").split("");
  const invalid = value && !isValidShortAnswerFormat(value);
  return (
    <div className="sa-sheet">
      <div className="sa-boxes" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`sa-cell ${chars[i] ? "is-filled" : ""}`}>
            {chars[i] || ""}
          </span>
        ))}
      </div>
      <div className="sa-input-wrap">
        <label className="field-label" htmlFor={`sa-input-${qNumber}`}>
          Đáp số (tối đa 4 ký tự)
        </label>
        <input
          id={`sa-input-${qNumber}`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="field-input num"
          placeholder="Ví dụ: -2,5"
          disabled={disabled}
          value={value || ""}
          onChange={(e) => onChange(sanitizeShortAnswer(e.target.value))}
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={`sa-help-${qNumber}`}
        />
        <span id={`sa-help-${qNumber}`} className="field-help">
          {invalid
            ? "Đáp số chưa hoàn chỉnh: cần có chữ số sau dấu phẩy."
            : "Chỉ dùng chữ số, dấu âm (-) ở đầu và một dấu phẩy thập phân."}
        </span>
      </div>
    </div>
  );
}

function TrueFalseSheet({ question, value, onChange, disabled = false }) {
  const map = value && typeof value === "object" ? value : {};
  const setOne = (code, v) => {
    if (disabled) return;
    const next = { ...map };
    if (next[code] === v) delete next[code];
    else next[code] = v;
    onChange(next);
  };
  return (
    <div className="tf-list" role="group" aria-label="Chọn Đúng hoặc Sai cho từng ý">
      {(question.options || []).map((o, idx) => {
        const cur = map[o.code];
        const displayCode = String.fromCharCode(97 + idx);
        return (
          <div key={o.id || o.code} className="tf-row">
            <div className="tf-statement">
              <span className="option-keycap" aria-hidden="true">
                {displayCode}
              </span>
              <span className="option-text">
                <MathText text={o.text} />
              </span>
            </div>
            <div className="tf-controls">
              <button
                type="button"
                className={`tf-choice ${cur === true ? "is-true-selected" : ""}`}
                aria-pressed={cur === true}
                aria-label={`Ý ${displayCode}: Đúng`}
                disabled={disabled}
                onClick={() => setOne(o.code, true)}
              >
                Đúng
              </button>
              <button
                type="button"
                className={`tf-choice ${cur === false ? "is-false-selected" : ""}`}
                aria-pressed={cur === false}
                aria-label={`Ý ${displayCode}: Sai`}
                disabled={disabled}
                onClick={() => setOne(o.code, false)}
              >
                Sai
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ExamTake({ token, examId, me, onClose }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [answers, setAnswers] = useState({});
  const [timeLeft, setTimeLeft] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isTimeUp, setIsTimeUp] = useState(false);
  const [flagged, setFlagged] = useState({});
  const [sectionIdx, setSectionIdx] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [lastSavedText, setLastSavedText] = useState("");
  const [proctorStarted, setProctorStarted] = useState(false);
  const [draftViolations, setDraftViolations] = useState([]);
  const [submittedResult, setSubmittedResult] = useState(null);
  const [reviewingSubmitted, setReviewingSubmitted] = useState(false);
  const [pinnedPassageId, setPinnedPassageId] = useState(null);
  const [dismissedPassageId, setDismissedPassageId] = useState(null);
  const [selectedPassageId, setSelectedPassageId] = useState(null);
  const [activeQuestionId, setActiveQuestionId] = useState(null);
  const [splitRatio, setSplitRatio] = useState(DEFAULT_SPLIT_RATIO);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const [mobilePassageOpen, setMobilePassageOpen] = useState(false);

  const overlayRef = useRef(null);
  const splitContainerRef = useRef(null);
  const questionPaneRef = useRef(null);
  const suppressObserverUntilRef = useRef(0);
  const prevSplitActiveRef = useRef(false);
  const latestAnswers = useRef(answers);
  const latestTimeLeft = useRef(timeLeft);
  const latestViolations = useRef([]);
  const isDraftDirtyRef = useRef(false);
  const syncJitterMsRef = useRef(Math.floor(Math.random() * 5000));
  const autoSubmitScheduledRef = useRef(false);
  const autoSubmitTimerRef = useRef(null);
  const { toast, confirm } = useFeedback();

  const localDraftKey = `webexam_draft_${examId}_${me.id}`;

  const writeLocalDraft = useCallback(
    (nextAnswers, overrideViolations = null) => {
      try {
        localStorage.setItem(
          localDraftKey,
          JSON.stringify({
            exam_id: examId,
            user_id: me.id,
            answers: nextAnswers,
            remaining_seconds:
              latestTimeLeft.current !== null && latestTimeLeft.current >= 0
                ? latestTimeLeft.current
                : 0,
            violations: Array.isArray(overrideViolations)
              ? overrideViolations
              : latestViolations.current,
            saved_at_ms: Date.now()
          })
        );
      } catch {
        // ignore storage quota errors
      }
    },
    [localDraftKey, examId, me.id]
  );

  const removeLocalDraft = useCallback(() => {
    try {
      localStorage.removeItem(localDraftKey);
    } catch {
      // ignore storage errors
    }
  }, [localDraftKey]);

  const updateAnswers = useCallback(
    (updater) => {
      if (isTimeUp || isSubmitting) return;
      setAnswers((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        latestAnswers.current = next;
        isDraftDirtyRef.current = true;
        writeLocalDraft(next);
        return next;
      });
    },
    [isTimeUp, isSubmitting, writeLocalDraft]
  );

  useEffect(() => {
    latestAnswers.current = answers;
    latestTimeLeft.current = timeLeft;
  }, [answers, timeLeft]);

  const antiCheatEnabled = Boolean(data?.exam?.anti_cheat_enabled);
  const maxViolations = Number(data?.exam?.max_violations) > 0 ? Number(data.exam.max_violations) : 3;
  const examActive = Boolean(data) && !submittedResult && (!antiCheatEnabled || proctorStarted);

  const isEnglishReadingExam = Boolean(data?.exam && isEnglishExam(data.exam));
  const currentSection = data?.sections?.length
    ? data.sections[Math.min(sectionIdx, data.sections.length - 1)]
    : null;

  const passageGroups = useMemo(
    () => (isEnglishReadingExam && currentSection ? extractPassageGroups(currentSection.items) : []),
    [isEnglishReadingExam, currentSection]
  );

  const hasEnglishPassages = isEnglishReadingExam && passageGroups.length > 0;
  // Tự động nhận diện: khi câu đang làm thuộc bài đọc -> chia 3 phần (Bài đọc | Làm bài | Phiếu trả lời).
  // Khi không phải bài đọc (hoặc học sinh chủ động bấm Bỏ ghim cho bài đó) -> giữ giao diện 2 phần bình thường.
  const effectiveActiveQuestionId =
    activeQuestionId ?? currentSection?.items?.[0]?.id ?? null;

  const autoSplitState = useMemo(
    () =>
      resolveAutoSplitReading({
        hasEnglishPassages,
        groups: passageGroups,
        activeQuestionId: effectiveActiveQuestionId,
        pinnedPassageId,
        dismissedPassageId
      }),
    [hasEnglishPassages, passageGroups, effectiveActiveQuestionId, pinnedPassageId, dismissedPassageId]
  );

  const isSplitReadingActive = autoSplitState.isSplitActive;
  const displayedPassageGroup =
    autoSplitState.activeGroup ||
    resolveDisplayedPassageGroup({
      groups: passageGroups,
      pinnedPassageId,
      selectedPassageId,
      activeQuestionId: effectiveActiveQuestionId
    });

  const passageGroupByStartIndex = useMemo(() => {
    const map = new Map();
    passageGroups.forEach((g) => map.set(g.startIndex, g));
    return map;
  }, [passageGroups]);

  // Reset trạng thái bài đọc khi đổi phần thi hoặc tải xong đề mới
  useEffect(() => {
    const firstId = currentSection?.items?.[0]?.id ?? null;
    setPinnedPassageId(null);
    setDismissedPassageId(null);
    setSelectedPassageId(null);
    setActiveQuestionId(firstId);
    setMobilePassageOpen(false);
  }, [sectionIdx, examId, currentSection?.value, currentSection?.items?.length]);

  // Giữ đúng vị trí câu đang làm khi bố cục tự chuyển giữa 2 phần và 3 phần (chống nhảy cuộn)
  useEffect(() => {
    if (prevSplitActiveRef.current === isSplitReadingActive) return;
    prevSplitActiveRef.current = isSplitReadingActive;
    suppressObserverUntilRef.current = Date.now() + 280;
    if (!effectiveActiveQuestionId) return;
    requestAnimationFrame(() => {
      document
        .getElementById(`question-${effectiveActiveQuestionId}`)
        ?.scrollIntoView({ behavior: "auto", block: "start" });
    });
  }, [isSplitReadingActive, effectiveActiveQuestionId]);

  // Theo dõi câu hỏi đang nằm trong khung nhìn ở CẢ chế độ 2 phần và 3 phần để tự động bật/tắt khung bài đọc
  useEffect(() => {
    if (!hasEnglishPassages || !examActive) return;
    const rootEl = isSplitReadingActive ? questionPaneRef.current : overlayRef.current;
    if (!rootEl || typeof IntersectionObserver === "undefined") return;

    const nodes = rootEl.querySelectorAll("[data-question-id]");
    if (!nodes.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressObserverUntilRef.current) return;
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (!visible.length) return;
        const rawId = visible[0].target.getAttribute("data-question-id");
        if (!rawId) return;
        const matched = (currentSection?.items || []).find((item) => String(item.id) === rawId);
        if (!matched) return;
        setActiveQuestionId((prev) => (prev === matched.id ? prev : matched.id));
        const grp = findPassageGroupForQuestion(passageGroups, matched.id);
        setPinnedPassageId((prev) => (prev && grp && prev === grp.id ? prev : null));
        if (grp) {
          setSelectedPassageId(null);
        }
      },
      {
        root: rootEl,
        rootMargin: "-10% 0px -65% 0px",
        threshold: 0.1
      }
    );

    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [hasEnglishPassages, isSplitReadingActive, examActive, currentSection, passageGroups]);

  // Kéo thanh chia tỷ lệ giữa bài đọc (trái) và câu hỏi (giữa) trong bố cục 3 phần
  const handleStartSplitResize = useCallback((event) => {
    if (!splitContainerRef.current) return;
    event.preventDefault();
    setIsResizingSplit(true);

    const onMove = (moveEvent) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const isThreeColDesktop = typeof window !== "undefined" && window.innerWidth > 1088;
      const availableWidth = isThreeColDesktop ? rect.width - 282 : rect.width - 10;
      if (availableWidth <= 0) return;
      const nextRatio = clampSplitRatio((moveEvent.clientX - rect.left) / availableWidth);
      setSplitRatio(nextRatio);
    };

    const onUp = () => {
      setIsResizingSplit(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, []);

  const handleSplitResizerKeyDown = useCallback((event) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSplitRatio((r) => clampSplitRatio(r - 0.03));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSplitRatio((r) => clampSplitRatio(r + 0.03));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSplitRatio(DEFAULT_SPLIT_RATIO);
    }
  }, []);

  const handlePinPassage = useCallback((group) => {
    if (!group) return;
    setDismissedPassageId(null);
    setPinnedPassageId(group.id);
    setSelectedPassageId(group.id);
    setPaletteOpen(false);
  }, []);

  const handleUnpinPassage = useCallback(() => {
    const currentId = displayedPassageGroup?.id || pinnedPassageId || null;
    setDismissedPassageId(currentId);
    setPinnedPassageId(null);
    setSelectedPassageId(null);
    setMobilePassageOpen(false);
  }, [displayedPassageGroup?.id, pinnedPassageId]);

  const handleSelectPassageTab = useCallback((group) => {
    if (!group) return;
    setDismissedPassageId(null);
    setPinnedPassageId(group.id);
    setSelectedPassageId(group.id);
  }, []);

  const handleFocusQuestionContext = useCallback(
    (qId) => {
      setActiveQuestionId(qId);
      const grp = findPassageGroupForQuestion(passageGroups, qId);
      if (grp) {
        setSelectedPassageId(null);
        setPinnedPassageId((prev) => (prev && prev === grp.id ? prev : null));
      } else {
        setPinnedPassageId(null);
        setSelectedPassageId(null);
      }
    },
    [passageGroups]
  );

  const handleJumpToPassageQuestions = useCallback((group) => {
    if (!group?.firstQuestionId) return;
    setMobilePassageOpen(false);
    setTimeout(() => {
      document
        .getElementById(`question-${group.firstQuestionId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  }, []);

  const persistDraftNow = useCallback(
    (overrideViolations = null, force = false) => {
      if (!data || isSubmitting) return;
      if (!force && !isDraftDirtyRef.current) return;
      const vList = Array.isArray(overrideViolations) ? overrideViolations : latestViolations.current;
      const currentRemaining = latestTimeLeft.current;
      saveExamDraft({
        exam_id: examId,
        user_id: me.id,
        answers: latestAnswers.current,
        remaining_seconds: currentRemaining < 0 ? 0 : currentRemaining,
        violations: vList
      })
        .then(() => {
          isDraftDirtyRef.current = false;
          const now = new Date();
          setLastSavedText(
            `Đã đồng bộ lúc ${String(now.getHours()).padStart(2, "0")}:${String(
              now.getMinutes()
            ).padStart(2, "0")}`
          );
        })
        .catch((err) => console.error("Lỗi lưu nháp:", err));
    },
    [data, isSubmitting, examId, me.id, token]
  );

  // A. XÁC THỰC CA THI TRƯỚC KHI TẢI ĐỀ (CHẶN VÀO SỚM, HẾT HẠN, HẾT LƯỢT, SAI LỚP, SAI PIN)
  const fetchExamAndDraft = async () => {
    setLoadError("");
    let storedPin = "";
    try {
      storedPin = sessionStorage.getItem(`webexam_pin_${examId}`) || "";
    } catch {
      storedPin = "";
    }

    try {
      // 1. Xác thực ca thi trên Server trước khi tải câu hỏi
      await verifyExamSession({ exam_id: examId, access_code: storedPin });

      // 2. Tải đề thi & kiểm tra dự phòng phía client (bảo vệ cả khi chạy local dev không có /api)
      const r = await getExamForStudent(examId);
      const clientCheck = validateExamSessionAccess({
        exam: r.exam,
        studentProfile: me,
        existingAttemptCount: 0,
        providedAccessCode: storedPin,
        nowMs: Date.now(),
        isSubmitPhase: false
      });
      if (!clientCheck.ok) {
        setLoadError(clientCheck.error);
        return;
      }

      const all = r.questions || [];
      const sections = QUESTION_TYPES.map((t) => {
        const filtered = all.filter((q) => (q.question_type || "multiple_choice") === t.value);
        // Đảo câu hỏi & các ý nhỏ trong cùng phần thi (Phần I: câu + A/B/C/D; Phần II: câu + ý a/b/c/d; Phần III: câu)
        // Với đề có bài đọc (như Tiếng Anh), các câu chỉ đảo trong CÙNG 1 bài đọc.
        const items = shuffleSectionQuestions(filtered, t.value);
        return { ...t, items };
      }).filter((s) => s.items.length > 0);

      setData({ exam: r.exam, sections, questions: sections.flatMap((s) => s.items) });
      if (!r.exam?.anti_cheat_enabled) {
        setProctorStarted(true);
      }

      const totalDuration = (r.exam?.duration || 50) * 60;
      let localDraft = null;
      try {
        const rawLocal = localStorage.getItem(localDraftKey);
        if (rawLocal) localDraft = JSON.parse(rawLocal);
      } catch {
        localDraft = null;
      }

      let remoteDraft = null;
      try {
        remoteDraft = await getExamDraft(examId, me.id);
      } catch {
        remoteDraft = null;
      }

      const localTs = Number(localDraft?.saved_at_ms) || 0;
      const remoteTs = parseIsoTimestampMs(remoteDraft?.updated_at) || 0;
      const chosenDraft =
        localDraft && (!remoteDraft || localTs >= remoteTs) ? localDraft : remoteDraft;

      if (chosenDraft) {
        const saved =
          typeof chosenDraft.answers === "string"
            ? JSON.parse(chosenDraft.answers)
            : chosenDraft.answers;
        setAnswers(saved || {});
        latestAnswers.current = saved || {};
        const restoredViolations = Array.isArray(chosenDraft.violations)
          ? chosenDraft.violations
          : [];
        setDraftViolations(restoredViolations);
        latestViolations.current = restoredViolations;
        const remain =
          chosenDraft.remaining_seconds !== undefined
            ? Number(chosenDraft.remaining_seconds)
            : totalDuration - (chosenDraft.duration_seconds || 0);
        setTimeLeft(remain > 0 ? remain : 0);
        isDraftDirtyRef.current = Boolean(localDraft && localTs > remoteTs);
        setLastSavedText("Đã khôi phục bản nháp");
      } else {
        setAnswers({});
        latestAnswers.current = {};
        setDraftViolations([]);
        latestViolations.current = [];
        isDraftDirtyRef.current = false;
        setTimeLeft(totalDuration);
      }
    } catch (err) {
      setLoadError(
        err?.message || "Không thể mở phòng thi lúc này. Kiểm tra kết nối và thử lại."
      );
    }
  };

  useEffect(() => {
    fetchExamAndDraft();
    return () => {
      if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
      safeExitFullscreen();
    };
  }, [examId, token, me.id]);

  // B. ĐỒNG HỒ ĐẾM NGƯỢC + AUTO-SUBMIT JITTER (0 - 6.000 MS) CHỐNG NGHẼN ĐỒNG LOẠT
  useEffect(() => {
    if (timeLeft === null || isSubmitting || !examActive) return;
    if (timeLeft <= 0) {
      if (!isTimeUp) setIsTimeUp(true);
      if (!autoSubmitScheduledRef.current) {
        autoSubmitScheduledRef.current = true;
        const jitterMs = Math.floor(Math.random() * 6000);
        autoSubmitTimerRef.current = setTimeout(() => {
          submit(true, "timeout");
        }, jitterMs);
      }
      return;
    }
    const timer = setInterval(() => setTimeLeft((p) => p - 1), 1000);
    return () => clearInterval(timer);
  }, [timeLeft, isSubmitting, isTimeUp, examActive]);

  // C. ĐỒNG BỘ NHÁP THÔNG MINH 60 GIÂY (+ 0-5S JITTER) CHỈ KHI CÓ THAY ĐỔI + FLUSH KHI RỜI TAB
  useEffect(() => {
    if (isSubmitting || !examActive) return;
    const intervalMs = 60000 + syncJitterMsRef.current;
    const autosaveTimer = setInterval(() => {
      if (!isDraftDirtyRef.current) return;
      persistDraftNow(null, false);
    }, intervalMs);

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden" && isDraftDirtyRef.current) {
        persistDraftNow(null, true);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearInterval(autosaveTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isSubmitting, examActive, persistDraftNow]);

  const stateOf = (q) => getQuestionProgressState(q, answers[q.id]);

  // D. NỘP BÀI (Hỗ trợ nộp thường, hết giờ và tự động thu bài do vượt quá giới hạn vi phạm)
  const submit = async (isAuto = false, autoReason = null, overrideViolations = null) => {
    if (!data || isSubmitting) return;
    const notDone = data.questions.filter((q) => stateOf(q) !== "answered").length;

    if (!isAuto && notDone > 0) {
      proctor.suppressBriefly(5000);
      const ok = await confirm({
        title: "Xác nhận nộp bài",
        description: `Còn ${notDone} câu chưa hoàn thành (bao gồm câu Đúng/Sai chưa chọn đủ 4 ý hoặc ô đáp số còn trống). Bạn vẫn muốn nộp bài?`,
        confirmLabel: "Nộp bài",
        cancelLabel: "Tiếp tục làm"
      });
      if (!ok) return;
    }

    setIsSubmitting(true);
    await safeExitFullscreen();
    const vList = Array.isArray(overrideViolations) ? overrideViolations : latestViolations.current;
    const currentRemaining = latestTimeLeft.current;
    let storedPin = "";
    try {
      storedPin = sessionStorage.getItem(`webexam_pin_${examId}`) || "";
    } catch {
      storedPin = "";
    }

    try {
      const elapsedSeconds = Math.max(
        0,
        (Number(data.exam.duration) || 50) * 60 - (currentRemaining < 0 ? 0 : currentRemaining)
      );
      const res = await submitExamAndGrade({
        exam_id: examId,
        user_id: me.id,
        answers: latestAnswers.current,
        duration_seconds: elapsedSeconds,
        violations: vList,
        violation_count: vList.length,
        auto_submitted_reason: autoReason || (isAuto ? "timeout" : null),
        access_code: storedPin
      });
      removeLocalDraft();
      isDraftDirtyRef.current = false;
      try {
        sessionStorage.removeItem(`webexam_pin_${examId}`);
      } catch {
        // ignore storage errors
      }
      if (autoReason === "violation_limit") {
        toast.warning("Vượt quá số lần vi phạm quy chế cho phép. Bài thi đã bị tự động hủy và nhận 0 điểm.");
      } else {
        toast.success(isAuto ? "Hết giờ làm bài. Hệ thống đã tự động thu bài." : "Đã nộp bài làm.");
      }
      const isDisqualified =
        Boolean(res?.disqualified) ||
        res?.auto_submitted_reason === "violation_limit" ||
        autoReason === "violation_limit";
      setSubmittedResult({
        submissionId: res?.id || null,
        title: data.exam.title,
        subject: data.exam.subject,
        grade_level: data.exam.grade_level,
        score: isDisqualified ? 0 : Number(res?.score ?? 0),
        original_score: Number(res?.original_score ?? res?.score ?? 0),
        penalty_percent: isDisqualified
          ? 100
          : Number(res?.penalty_percent ?? (antiCheatEnabled && vList.length === 1 ? 25 : antiCheatEnabled && vList.length === 2 ? 50 : 0)),
        correct_count: isDisqualified ? 0 : Number(res?.correct_count ?? 0),
        total_questions: Number(res?.total_questions ?? data.questions.length),
        duration_seconds: elapsedSeconds,
        violation_count: vList.length,
        max_violations: Math.min(3, maxViolations),
        disqualified: isDisqualified,
        auto_submitted_reason: isDisqualified
          ? "violation_limit"
          : autoReason || (isAuto ? "timeout" : null),
        answers_locked: Boolean(res?.answers_locked),
        show_answers_mode: res?.show_answers_mode || data.exam.show_answers_mode || "immediately",
        exam_end_at: res?.exam_end_at || data.exam.end_at || null,
        submitted_at: new Date().toISOString()
      });
      setIsSubmitting(false);
    } catch (err) {
      toast.error(
        err?.message ||
          "Chưa gửi được bài làm do kết nối gián đoạn. Câu trả lời đã được lưu nháp; kiểm tra mạng và bấm Nộp bài lại."
      );
      autoSubmitScheduledRef.current = false;
      setIsSubmitting(false);
    }
  };

  const proctor = useExamProctor({
    enabled: antiCheatEnabled,
    started: examActive,
    isSubmitting,
    maxViolations,
    initialViolations: draftViolations,
    onViolationRecorded: (nextList) => {
      latestViolations.current = nextList;
      isDraftDirtyRef.current = true;
      writeLocalDraft(latestAnswers.current, nextList);
      persistDraftNow(nextList, true);
    },
    onForceSubmit: (nextList) => {
      latestViolations.current = nextList;
      submit(true, "violation_limit", nextList);
    }
  });

  const handleStartProctoredExam = async () => {
    await proctor.requestFullscreenNow();
    setProctorStarted(true);
  };

  const goToQuestion = (secIndex, qId) => {
    setSectionIdx(secIndex);
    setPaletteOpen(false);
    setMobilePassageOpen(false);
    handleFocusQuestionContext(qId);
    setTimeout(() => {
      document.getElementById(`question-${qId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  const changeSection = (next) => {
    setSectionIdx(next);
    questionPaneRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    overlayRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleFlag = (qId) => setFlagged((prev) => ({ ...prev, [qId]: !prev[qId] }));

  const goToNextUnanswered = () => {
    if (!data) return;
    for (let s = 0; s < data.sections.length; s++) {
      const q = data.sections[s].items.find((it) => stateOf(it) !== "answered");
      if (q) {
        goToQuestion(s, q.id);
        return;
      }
    }
    toast.info("Bạn đã hoàn thành tất cả câu hỏi.");
  };

  if (loadError) {
    return (
      <div className="exam-room-overlay">
        <div className="app-main stack-md">
          <ErrorState title="Không mở được phòng thi" message={loadError} onRetry={fetchExamAndDraft} />
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Quay lại danh sách đề
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="exam-room-overlay" role="status" aria-busy="true">
        <div className="app-main stack-md">
          <div className="skeleton-line w-50 h-22" />
          <CardGridSkeleton count={3} />
        </div>
      </div>
    );
  }

  if (data.questions.length === 0) {
    return (
      <div className="exam-room-overlay">
        <div className="app-main stack-md">
          <EmptyState
            icon={<BookOpenIcon size={24} />}
            title="Đề thi chưa có câu hỏi"
            description="Giáo viên chưa thêm câu hỏi vào đề này. Vui lòng chọn đề khác."
          />
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Quay lại danh sách đề
          </button>
        </div>
      </div>
    );
  }

  if (submittedResult) {
    const isDisqualified =
      Boolean(submittedResult.disqualified) ||
      submittedResult.auto_submitted_reason === "violation_limit";
    const penaltyPct = isDisqualified ? 100 : Number(submittedResult.penalty_percent) || 0;
    const scoreText = (isDisqualified ? 0 : Number(submittedResult.score || 0)).toFixed(2);
    const originalScoreText = Number(submittedResult.original_score ?? submittedResult.score ?? 0).toFixed(2);
    const spentMins = Math.floor((submittedResult.duration_seconds || 0) / 60);
    const spentSecs = (submittedResult.duration_seconds || 0) % 60;
    const spentClock = `${String(spentMins).padStart(2, "0")}:${String(spentSecs).padStart(2, "0")}`;
    const statusBanner = isDisqualified
      ? { cls: "tag-danger", text: "Bài thi bị hủy (0 điểm) · Vi phạm lần 3" }
      : penaltyPct > 0
      ? { cls: "tag-warning", text: `Đã nộp bài · Trừ ${penaltyPct}% điểm do vi phạm quy chế` }
      : submittedResult.auto_submitted_reason === "timeout"
      ? { cls: "tag-warning", text: "Hết giờ · Tự động thu bài" }
      : { cls: "tag-success", text: "Đã nộp bài thành công" };

    return (
      <div className="exam-room-overlay">
        <div className="app-main exam-result-wrap">
          <section className="surface-card exam-result-card stack-md" aria-labelledby="exam-result-heading">
            <div className="row-wrap">
              <span className={`tag ${statusBanner.cls}`}>
                {isDisqualified ? <XCircleIcon size={14} /> : <CheckCircleIcon size={14} />}
                <span>{statusBanner.text}</span>
              </span>
              {submittedResult.grade_level ? (
                <span className="tag tag-accent">{getGradeLabel(submittedResult.grade_level)}</span>
              ) : null}
              {submittedResult.subject ? (
                <span className="tag">{submittedResult.subject}</span>
              ) : null}
            </div>

            <div className="stack-xs">
              <h1 id="exam-result-heading" className="exam-result-title">
                {submittedResult.title}
              </h1>
              <p className="page-sub">
                {isDisqualified
                  ? `Bài thi đã bị tự động hủy và chấm 0 điểm do vi phạm quy chế phòng thi ${submittedResult.violation_count || 3} lần.`
                  : penaltyPct > 0
                  ? `Điểm gốc: ${originalScoreText}/10 · Đã trừ ${penaltyPct}% tổng điểm do vi phạm quy chế ${submittedResult.violation_count} lần.`
                  : "Kết quả bài thi bạn vừa hoàn thành (quy đổi thang điểm 10 theo chuẩn GDPT 2018)."}
              </p>
            </div>

            <div className={`exam-result-score-box ${isDisqualified ? "is-disqualified" : ""}`}>
              <span className="exam-result-score-label">
                {isDisqualified
                  ? "Bài thi bị hủy · Điểm số"
                  : penaltyPct > 0
                  ? `Điểm sau khi trừ ${penaltyPct}%`
                  : "Điểm bài thi"}
              </span>
              <div className="exam-result-score-value num">
                <strong>{scoreText}</strong>
                <span>/ 10</span>
              </div>
            </div>

            <div className="exam-result-meta-grid">
              <div className="exam-result-meta-item">
                <span className="page-sub">Thời gian làm bài</span>
                <strong className="num">{spentClock}</strong>
              </div>
              <div className="exam-result-meta-item">
                <span className="page-sub">Số câu hỏi</span>
                <strong className="num">{submittedResult.total_questions} câu</strong>
              </div>
              {submittedResult.violation_count > 0 ? (
                <div className="exam-result-meta-item">
                  <span className="page-sub">Vi phạm quy chế</span>
                  <strong className="num">{submittedResult.violation_count} lần</strong>
                </div>
              ) : null}
            </div>

            {submittedResult.answers_locked ? (
              <div className="well stack-xs" role="status">
                <strong>Đáp án và lời giải đang tạm khóa</strong>
                <p className="page-sub">
                  {submittedResult.show_answers_mode === "after_close" && submittedResult.exam_end_at
                    ? `Đáp án và lời giải mở sau ${formatSessionDateTimeVi(submittedResult.exam_end_at)}.`
                    : "Đề thi này chỉ công bố điểm số và không mở đáp án chi tiết."}
                </p>
              </div>
            ) : null}

            <div className="exam-result-actions">
              {submittedResult.submissionId && !submittedResult.answers_locked ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setReviewingSubmitted(true)}
                >
                  <EyeIcon size={16} />
                  <span>Xem chi tiết bài làm</span>
                </button>
              ) : null}
              <button
                type="button"
                className={
                  submittedResult.submissionId && !submittedResult.answers_locked
                    ? "btn btn-secondary"
                    : "btn btn-primary"
                }
                onClick={() => onClose(false)}
              >
                <BookOpenIcon size={16} />
                <span>Về danh sách đề thi</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onClose(true)}
              >
                <span>Xem lịch sử thi</span>
              </button>
            </div>
          </section>
        </div>

        {reviewingSubmitted && submittedResult.submissionId ? (
          <ExamReview
            token={token}
            submissionId={submittedResult.submissionId}
            onClose={() => setReviewingSubmitted(false)}
          />
        ) : null}
      </div>
    );
  }

  if (antiCheatEnabled && !proctorStarted) {
    return (
      <div className="exam-room-overlay">
        <div className="app-main proctor-gate-wrap">
          <section className="surface-card stack-md proctor-gate-card">
            <div className="row-wrap">
              <span className="tag tag-warning">
                <ShieldIcon size={14} />
                <span>Chế độ giám sát chống gian lận</span>
              </span>
              <span className="tag num">Tối đa {maxViolations} lần cảnh báo</span>
            </div>
            <h1>{data.exam.title}</h1>
            <p className="page-sub">
              Đề thi này áp dụng giám sát trực tuyến để đảm bảo công bằng. Đọc kỹ quy định trước khi bắt đầu:
            </p>
            <ul className="proctor-rules-list">
              <li>
                {supportsFullscreen()
                  ? "Phòng thi sẽ mở ở chế độ toàn màn hình (Fullscreen). Không thoát toàn màn hình khi chưa nộp bài."
                  : "Giữ nguyên cửa sổ trình duyệt làm bài trong suốt thời gian thi."}
              </li>
              <li>Không chuyển sang tab khác, không rời khỏi cửa sổ làm bài.</li>
              <li>Không sao chép (Copy), dán (Paste), bấm chuột phải hoặc mở DevTools (F12).</li>
              <li>
                Mỗi lần vi phạm sẽ bị ghi nhận và xử lý kỷ luật theo quy chế: <strong>lần 1 trừ 25% số điểm</strong>, <strong>lần 2 trừ 50% số điểm</strong>, <strong>lần 3 tự động hủy bài thi và chấm 0 điểm</strong>.
              </li>
            </ul>
            {draftViolations.length > 0 ? (
              <div className="image-note-hint">
                Bản nháp trước đó đã ghi nhận <strong>{draftViolations.length}/{maxViolations}</strong> lần vi phạm.
              </div>
            ) : null}
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStartProctoredExam}
              >
                <ShieldIcon size={16} />
                <span>
                  {supportsFullscreen()
                    ? "Bắt đầu làm bài & Bật toàn màn hình"
                    : "Tôi đã hiểu & Bắt đầu làm bài"}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onClose(false)}
              >
                Quay lại
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const total = data.questions.length;
  const answeredCount = data.questions.filter((q) => stateOf(q) === "answered").length;
  const partialCount = data.questions.filter((q) => stateOf(q) === "partial").length;
  const flaggedCount = Object.values(flagged).filter(Boolean).length;
  const progressRatio = total > 0 ? answeredCount / total : 0;
  const section = data.sections[Math.min(sectionIdx, data.sections.length - 1)];
  const isUrgent = timeLeft !== null && timeLeft < 300;
  const safe = Math.max(0, timeLeft || 0);
  const clock =
    timeLeft !== null
      ? `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`
      : "--:--";

  return (
    <div
      ref={overlayRef}
      className={`exam-room-overlay ${isSplitReadingActive ? "is-split-reading" : ""} ${
        isResizingSplit ? "is-resizing-split" : ""
      }`}
    >
      <header className="exam-room-topbar">
        <div className={`exam-room-topbar-inner ${isSplitReadingActive ? "is-wide" : ""}`}>
          <div className="exam-room-title-group">
            <h1 className="exam-room-title" title={data.exam.title}>
              {data.exam.title}
            </h1>
          </div>
          <div className="exam-room-status">
            {isSplitReadingActive ? (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm reading-palette-trigger"
                  onClick={() => setPaletteOpen((v) => !v)}
                  aria-expanded={paletteOpen}
                >
                  <GridIcon size={15} />
                  <span className="num">
                    Phiếu trả lời ({answeredCount}/{total})
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm reading-topbar-submit"
                  onClick={() => submit(false)}
                  disabled={isSubmitting}
                >
                  <SendIcon size={14} />
                  <span>{isSubmitting ? "Đang nộp…" : "Nộp bài"}</span>
                </button>
              </>
            ) : null}
            {antiCheatEnabled ? (
              <span
                className={`tag num ${
                  proctor.violationCount >= maxViolations
                    ? "tag-danger"
                    : proctor.violationCount > 0
                    ? "tag-warning"
                    : "tag-accent"
                }`}
              >
                <ShieldIcon size={13} />
                <span>
                  Vi phạm: {proctor.violationCount}/{maxViolations}
                </span>
              </span>
            ) : null}
            <span className="exam-progress-meta">
              Hoàn thành {answeredCount}/{total} câu
              {lastSavedText ? ` (${lastSavedText})` : ""}
            </span>
            <div
              className={`exam-timer ${isUrgent ? "is-urgent" : ""}`}
              role="timer"
              aria-label={`Thời gian còn lại ${clock}`}
            >
              <ClockIcon size={18} />
              <span>{clock}</span>
            </div>
          </div>
        </div>
        <div className="exam-progress-track" aria-hidden="true">
          <div className="exam-progress-fill" style={{ transform: `scaleX(${progressRatio})` }} />
        </div>
      </header>

      <div
        ref={splitContainerRef}
        className={`exam-room-body ${isSplitReadingActive ? "is-split-reading" : ""}`}
        style={
          isSplitReadingActive
            ? {
                "--reading-split-left": `${(splitRatio * 100).toFixed(2)}%`,
                "--reading-split-ratio": splitRatio.toFixed(4)
              }
            : undefined
        }
      >
        {isSplitReadingActive && displayedPassageGroup ? (
          <>
            <EnglishReadingPane
              groups={passageGroups}
              activeGroup={displayedPassageGroup}
              onSelectGroup={handleSelectPassageTab}
              onJumpToQuestions={handleJumpToPassageQuestions}
              onUnpin={handleUnpinPassage}
              onCloseMobile={() => setMobilePassageOpen(false)}
              className={mobilePassageOpen ? "is-mobile-open" : ""}
            />
            <div
              className="reading-split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Điều chỉnh độ rộng khung bài đọc và khung câu hỏi"
              aria-valuemin={35}
              aria-valuemax={65}
              aria-valuenow={Math.round(splitRatio * 100)}
              tabIndex={0}
              onPointerDown={handleStartSplitResize}
              onKeyDown={handleSplitResizerKeyDown}
              title="Kéo để thay đổi tỷ lệ chiều rộng (hoặc dùng phím mũi tên trái/phải)"
            >
              <span className="reading-split-resizer-grip" aria-hidden="true" />
            </div>
          </>
        ) : null}

        <div
          ref={questionPaneRef}
          className={isSplitReadingActive ? "question-sheet-pane" : "question-sheet-wrapper"}
        >
        <div className="question-sheet">
          {isTimeUp ? (
            <div className="well" role="status" aria-live="polite">
              <strong>Đã hết thời gian làm bài. Hệ thống đang thu và chấm bài tự động…</strong>
            </div>
          ) : null}
          {data.sections.length > 1 ? (
            <div className="segmented" role="tablist" aria-label="Chuyển phần thi">
              {data.sections.map((s, i) => (
                <button
                  key={s.value}
                  type="button"
                  role="tab"
                  aria-selected={i === sectionIdx}
                  className={`seg-btn ${i === sectionIdx ? "is-active" : ""}`}
                  onClick={() => changeSection(i)}
                >
                  {s.partLabel} ({s.items.filter((q) => stateOf(q) === "answered").length}/
                  {s.items.length})
                </button>
              ))}
            </div>
          ) : null}

          <div className="section-banner">
            <strong className="section-banner-title">{section.sectionTitle}</strong>
            <span className="section-banner-guide">{section.sectionGuide}</span>
          </div>

          {section.items.map((q, i) => {
            const isQFlagged = !!flagged[q.id];
            const st = stateOf(q);
            const passageText = String(q.passage || "").trim();
            const prevPassage = i > 0 ? String(section.items[i - 1]?.passage || "").trim() : "";
            const showPassage = Boolean(passageText) && passageText !== prevPassage;
            let groupEnd = i;
            if (showPassage) {
              while (
                groupEnd + 1 < section.items.length &&
                String(section.items[groupEnd + 1]?.passage || "").trim() === passageText
              ) {
                groupEnd += 1;
              }
            }
            const groupForStart = passageGroupByStartIndex.get(i) || null;
            const isGroupDisplayed = Boolean(
              groupForStart && displayedPassageGroup?.id === groupForStart.id
            );
            return (
              <React.Fragment key={q.id}>
                {showPassage ? (
                  isSplitReadingActive && groupForStart ? (
                    <div
                      className={`passage-anchor-bar ${isGroupDisplayed ? "is-active" : ""}`}
                      aria-label={`${groupForStart.title}, ${groupForStart.rangeLabel}`}
                    >
                      <div className="passage-anchor-meta">
                        <span className="tag tag-accent">{groupForStart.title}</span>
                        <span className="page-sub num">
                          Áp dụng cho {groupForStart.rangeLabel}
                        </span>
                      </div>
                      {isGroupDisplayed ? (
                        <div className="row-wrap">
                          <span className="page-sub reading-desktop-only">Đang ghim bên trái</span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm reading-desktop-only-flex"
                            onClick={handleUnpinPassage}
                          >
                            <PinIcon size={13} filled />
                            <span>Bỏ ghim</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm reading-mobile-only"
                            onClick={() => {
                              handlePinPassage(groupForStart);
                              setMobilePassageOpen(true);
                            }}
                          >
                            <BookOpenIcon size={13} />
                            <span>Xem bài đọc</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            handlePinPassage(groupForStart);
                            setMobilePassageOpen(true);
                          }}
                        >
                          <PinIcon size={13} />
                          <span>Ghim bài đọc này</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <section className="passage-box" aria-label="Đoạn văn đọc hiểu">
                      <div className="passage-box-head">
                        <div className="passage-anchor-meta">
                          <span className="tag tag-accent">
                            {groupForStart ? groupForStart.title : "Đoạn văn / Ngữ liệu đọc hiểu"}
                          </span>
                          <span className="page-sub num">
                            {groupEnd > i
                              ? `Áp dụng cho Câu ${i + 1} – Câu ${groupEnd + 1}`
                              : `Áp dụng cho Câu ${i + 1}`}
                          </span>
                        </div>
                        {hasEnglishPassages && groupForStart ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm passage-pin-btn"
                            onClick={() => {
                              handlePinPassage(groupForStart);
                              setMobilePassageOpen(true);
                            }}
                            title="Ghim bài đọc sang cột bên trái (chia màn hình 3 phần)"
                          >
                            <PinIcon size={14} />
                            <span>Ghim bài đọc</span>
                          </button>
                        ) : null}
                      </div>
                      <div className="passage-box-body">
                        <MathText text={passageText} />
                      </div>
                    </section>
                  )
                ) : null}
                <article
                  id={`question-${q.id}`}
                  data-question-id={q.id}
                  className={`surface-card question-block ${isQFlagged ? "is-flagged" : ""}`}
                  onClick={() => handleFocusQuestionContext(q.id)}
                >
                <div className="question-head">
                  <div>
                    <div className="question-number">
                      <span>Câu {i + 1}</span>
                      {st === "answered" ? <span className="tag tag-accent">Đã trả lời</span> : null}
                      {st === "partial" ? <span className="tag">Chưa đủ</span> : null}
                    </div>
                    <div className="question-prompt">
                      <MathText text={stripLeadingQuestionPrefix(q.text)} />
                    </div>
                    <QuestionMedia question={q} alt={`Hình minh họa Câu ${i + 1}`} />
                  </div>
                  <button
                    type="button"
                    className={`flag-toggle ${isQFlagged ? "is-flagged" : ""}`}
                    onClick={() => toggleFlag(q.id)}
                    aria-pressed={isQFlagged}
                  >
                    <FlagIcon size={14} filled={isQFlagged} />
                    <span>{isQFlagged ? "Xem lại" : "Đánh dấu"}</span>
                  </button>
                </div>

                {q.question_type === "true_false" ? (
                  <TrueFalseSheet
                    question={q}
                    value={answers[q.id]}
                    disabled={isTimeUp || isSubmitting}
                    onChange={(v) => updateAnswers((prev) => ({ ...prev, [q.id]: v }))}
                  />
                ) : q.question_type === "short_answer" ? (
                  <ShortAnswerSheet
                    qNumber={q.id}
                    value={answers[q.id]}
                    disabled={isTimeUp || isSubmitting}
                    onChange={(v) =>
                      updateAnswers((prev) => {
                        const next = { ...prev };
                        if (v) next[q.id] = v;
                        else delete next[q.id];
                        return next;
                      })
                    }
                  />
                ) : (
                  <div className="option-stack" role="radiogroup" aria-label={`Đáp án câu ${i + 1}`}>
                    {(q.options || []).map((opt, optIdx) => {
                      const isChecked = answers[q.id] === opt.code;
                      return (
                        <label
                          key={opt.id || opt.code}
                          className={`option-row ${isChecked ? "is-selected" : ""}`}
                        >
                          <input
                            type="radio"
                            className="option-radio-native"
                            name={`question-${q.id}`}
                            checked={isChecked}
                            disabled={isTimeUp || isSubmitting}
                            onChange={() => updateAnswers((prev) => ({ ...prev, [q.id]: opt.code }))}
                          />
                          <span className="option-keycap" aria-hidden="true">
                            {String.fromCharCode(65 + optIdx)}
                          </span>
                          <span className="option-text">
                            <MathText text={opt.text} />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                </article>
              </React.Fragment>
            );
          })}

          {data.sections.length > 1 ? (
            <nav className="exam-pager" aria-label="Chuyển phần">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={sectionIdx === 0}
                onClick={() => changeSection(sectionIdx - 1)}
              >
                <ChevronLeftIcon size={16} />
                <span>Phần trước</span>
              </button>
              <span className="page-sub">{section.partLabel}</span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={sectionIdx >= data.sections.length - 1}
                onClick={() => changeSection(sectionIdx + 1)}
              >
                <span>Phần tiếp theo</span>
                <ChevronRightIcon size={16} />
              </button>
            </nav>
          ) : null}
        </div>
        </div>

        <div
          className={`mobile-sheet-backdrop ${
            paletteOpen || mobilePassageOpen ? "is-open" : ""
          } ${isSplitReadingActive ? "is-split-drawer-backdrop" : ""}`}
          onClick={() => {
            setPaletteOpen(false);
            setMobilePassageOpen(false);
          }}
          aria-hidden="true"
        />

        <aside
          className={`surface-card palette-aside ${paletteOpen ? "is-open" : ""} ${
            isSplitReadingActive ? "is-split-drawer" : ""
          }`}
          aria-label="Phiếu trả lời"
        >
          <div className="auth-row">
            <h2>Phiếu trả lời</h2>
            <div className="row-wrap">
              <span className="tag num">
                {answeredCount}/{total}
              </span>
              {isSplitReadingActive ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm reading-drawer-close-btn"
                  onClick={() => setPaletteOpen(false)}
                  aria-label="Đóng phiếu trả lời"
                >
                  <XIcon size={14} />
                </button>
              ) : null}
            </div>
          </div>

          <div className="palette-legend">
            <span className="legend-item">
              <span className="legend-swatch" aria-hidden="true" />
              <span>Chưa làm</span>
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-answered" aria-hidden="true" />
              <span>Đã xong ({answeredCount})</span>
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-partial" aria-hidden="true" />
              <span>Chưa đủ ({partialCount})</span>
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-flagged" aria-hidden="true" />
              <span>Xem lại ({flaggedCount})</span>
            </span>
          </div>

          {data.sections.map((s, sIdx) => (
            <div key={s.value} className="palette-section-group">
              <span className="palette-section-label">
                {s.partLabel}: {s.shortLabel}
              </span>
              <div className="palette-grid">
                {s.items.map((q, i) => {
                  const st = stateOf(q);
                  const isFlg = !!flagged[q.id];
                  return (
                    <button
                      key={q.id}
                      type="button"
                      className={`palette-key ${st === "answered" ? "is-answered" : ""} ${
                        st === "partial" ? "is-partial" : ""
                      } ${isFlg ? "is-flagged" : ""}`}
                      onClick={() => goToQuestion(sIdx, q.id)}
                      aria-label={`${s.partLabel} câu ${i + 1}, ${
                        st === "answered" ? "đã xong" : st === "partial" ? "chưa đủ" : "chưa làm"
                      }${isFlg ? ", đánh dấu xem lại" : ""}`}
                    >
                      <span>{i + 1}</span>
                      {isFlg ? <span className="palette-flag-corner" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="stack-sm">
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => submit(false)}
              disabled={isSubmitting}
              aria-busy={isSubmitting ? "true" : undefined}
            >
              <SendIcon size={16} />
              <span>{isSubmitting ? "Đang nộp bài…" : "Nộp bài"}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm btn-block"
              onClick={goToNextUnanswered}
            >
              Câu chưa xong
            </button>
          </div>
        </aside>
      </div>

      <div className="exam-mobile-bar">
        {hasEnglishPassages ? (
          <button
            type="button"
            className={`btn ${mobilePassageOpen ? "btn-primary" : "btn-secondary"}`}
            onClick={() => {
              setPaletteOpen(false);
              if (!pinnedPassageId && displayedPassageGroup) {
                setPinnedPassageId(displayedPassageGroup.id);
              }
              setMobilePassageOpen((v) => !v);
            }}
            aria-expanded={mobilePassageOpen}
          >
            <BookOpenIcon size={16} />
            <span>{displayedPassageGroup ? displayedPassageGroup.title : "Bài đọc"}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setMobilePassageOpen(false);
            setPaletteOpen((v) => !v);
          }}
          aria-expanded={paletteOpen}
        >
          <GridIcon size={16} />
          <span className="num">
            Phiếu trả lời ({answeredCount}/{total})
          </span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => submit(false)}
          disabled={isSubmitting}
        >
          <SendIcon size={16} />
          <span>{isSubmitting ? "Đang nộp…" : "Nộp bài"}</span>
        </button>
      </div>
      {proctor.activeWarning ? (
        <div className="modal-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="proctor-warn-title">
          <div className="modal-panel modal-panel-sm">
            <div className="modal-head">
              <div className="row-wrap">
                <XCircleIcon size={20} />
                <h2 id="proctor-warn-title">
                  {proctor.activeWarning.exceeded
                    ? "Vượt quá giới hạn vi phạm"
                    : `Cảnh báo vi phạm (${proctor.activeWarning.count}/${proctor.activeWarning.maxViolations})`}
                </h2>
              </div>
            </div>
            <div className="modal-scroll">
              <p>
                <strong>Hành vi phát hiện:</strong> {proctor.activeWarning.label}
              </p>
              <p className="page-sub">{proctor.activeWarning.detail}</p>
              {proctor.activeWarning.exceeded ? (
                <p className="field-error">
                  Bạn đã vi phạm quy chế lần thứ {proctor.activeWarning.count}/{proctor.activeWarning.maxViolations}. Hệ thống đang tự động hủy bài thi và chấm 0 điểm.
                </p>
              ) : (
                <p className="page-sub">
                  {proctor.activeWarning.count === 1
                    ? "Vi phạm lần 1: bài thi của bạn sẽ bị trừ 25% tổng số điểm. Vi phạm lần 2 sẽ bị trừ 50% điểm và lần 3 sẽ bị hủy bài (0 điểm)."
                    : proctor.activeWarning.count === 2
                    ? "Vi phạm lần 2: bài thi của bạn sẽ bị trừ 50% tổng số điểm. Nếu vi phạm thêm 1 lần nữa (lần 3), hệ thống sẽ tự động hủy bài thi và chấm 0 điểm ngay lập tức."
                    : `Còn ${Math.max(0, proctor.activeWarning.maxViolations - proctor.activeWarning.count)} lần trước khi hệ thống tự động hủy bài thi (0 điểm).`}
                </p>
              )}
              {!proctor.activeWarning.exceeded ? (
                <div className="confirm-dialog-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={proctor.dismissWarning}
                  >
                    {supportsFullscreen() && !proctor.isFullscreen
                      ? "Bật lại toàn màn hình & Tiếp tục"
                      : "Đã hiểu & Tiếp tục làm bài"}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export { getQuestionTypeMeta };
