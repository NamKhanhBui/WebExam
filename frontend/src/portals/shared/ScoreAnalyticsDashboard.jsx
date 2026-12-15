import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useBrand } from "../../context/BrandContext";
import {
  subscribeSubmissionsForAnalytics,
  getUsersByIds
} from "../../services/firebaseApi";
import {
  THPT_SUBJECTS,
  GRADE_LEVELS,
  getGradeLabel,
  getUserAssignedSubjects,
  isTeacherOnlyUser
} from "../../constants/thpt2018";
import { normalizeClassCode } from "../../../api/_examLogic.js";
import {
  UNASSIGNED_CLASS_KEY,
  UNASSIGNED_CLASS_LABEL,
  buildAnalyticsSnapshot,
  diffNewSubmissions,
  buildExcelSheetsData
} from "../../../api/_analyticsLogic.js";
import {
  BarChartIcon,
  DownloadIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldIcon,
  AlertTriangleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon
} from "../../components/Icons";
import { EmptyState, useFeedback } from "../../components/Feedback";

const TIME_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});

const DATETIME_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit"
});

const SCORE_FORMATTER = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const PERCENT_FORMATTER = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1
});

function formatScore(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  return SCORE_FORMATTER.format(Number(val));
}

function formatPercent(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  return `${PERCENT_FORMATTER.format(Number(val))}%`;
}

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return DATETIME_FORMATTER.format(d);
}

function AnalyticsSkeleton() {
  return (
    <div className="stack-lg" role="status" aria-busy="true" aria-label="Đang tải phân tích phổ điểm">
      <div className="surface-card stack-sm">
        <div className="skeleton-line w-35 h-22" />
        <div className="skeleton-line w-60 h-16" />
      </div>
      <div className="analytics-kpi-grid">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="surface-card stack-xs">
            <div className="skeleton-line w-50 h-14" />
            <div className="skeleton-line w-40 h-22" />
            <div className="skeleton-line w-70 h-14" />
          </div>
        ))}
      </div>
      <div className="analytics-charts-grid">
        <div className="surface-card stack-md">
          <div className="skeleton-line w-40 h-20" />
          <div className="skeleton-line w-100 h-160" />
        </div>
        <div className="surface-card stack-md">
          <div className="skeleton-line w-45 h-20" />
          <div className="skeleton-line w-100 h-38" />
          <div className="skeleton-line w-100 h-38" />
          <div className="skeleton-line w-100 h-38" />
        </div>
      </div>
      <div className="surface-card stack-sm">
        <div className="skeleton-line w-35 h-20" />
        <div className="skeleton-line w-100 h-38" />
        <div className="skeleton-line w-100 h-38" />
        <div className="skeleton-line w-100 h-38" />
      </div>
    </div>
  );
}

export function ScoreAnalyticsDashboard({ exams = [], portal = "teacher" }) {
  const { user } = useAuth();
  const { brand } = useBrand();
  const { toast } = useFeedback();
  const navigate = useNavigate();

  const portalBase = portal === "admin" ? "/admin" : "/teacher";
  const teacherOnly = portal === "teacher" && isTeacherOnlyUser(user);
  const assignedSubjects = useMemo(
    () => (teacherOnly ? getUserAssignedSubjects(user) : null),
    [teacherOnly, user]
  );
  const isUnassignedTeacher = teacherOnly && assignedSubjects.length === 0;
  const subjectsKey = Array.isArray(assignedSubjects) ? assignedSubjects.join("|") : "ALL";

  // Stream & real-time state
  const [displayedSubmissions, setDisplayedSubmissions] = useState([]);
  const [pendingSubmissions, setPendingSubmissions] = useState(null);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [loading, setLoading] = useState(!isUnassignedTeacher);
  const [streamError, setStreamError] = useState("");
  const [reconnectKey, setReconnectKey] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [tickerItems, setTickerItems] = useState([]);
  const [exporting, setExporting] = useState(false);

  // Brief 2s highlight sets for newly arrived live updates
  const [flashState, setFlashState] = useState({
    buckets: new Set(),
    classes: new Set(),
    exams: new Set(),
    students: new Set()
  });

  // Zero-read-waste cache for legacy submissions missing student_name/student_class
  const usersCacheRef = useRef({});
  const fetchedUserIdsRef = useRef(new Set());
  const [usersCacheVersion, setUsersCacheVersion] = useState(0);

  // Refs for stable access inside onSnapshot callback
  const autoUpdateRef = useRef(autoUpdate);
  autoUpdateRef.current = autoUpdate;
  const hasInitialSnapshotRef = useRef(false);
  const prevDisplayedRef = useRef([]);
  const flashTimerRef = useRef(null);

  // Filter state
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [gradeFilter, setGradeFilter] = useState("ALL");
  const [examFilter, setExamFilter] = useState("ALL");
  const [classFilter, setClassFilter] = useState("ALL");
  const [examModeFilter, setExamModeFilter] = useState("ALL");
  const [attemptMode, setAttemptMode] = useState("best");

  // Class table sorting & quick student filter
  const [classSort, setClassSort] = useState({ key: "classLabel", dir: "asc" });
  const [quickClassFilter, setQuickClassFilter] = useState("");

  // Student table search, chip filter, pagination
  const [studentQuery, setStudentQuery] = useState("");
  const [studentChip, setStudentChip] = useState("all");
  const [studentPage, setStudentPage] = useState(1);
  const [studentPageSize, setStudentPageSize] = useState(25);

  const examsById = useMemo(() => {
    const map = {};
    (Array.isArray(exams) ? exams : []).forEach((ex) => {
      if (ex?.id) map[ex.id] = ex;
    });
    return map;
  }, [exams]);
  const examsByIdRef = useRef(examsById);
  examsByIdRef.current = examsById;

  const hydrateMissingLegacyUsers = useCallback((submissionsList) => {
    const missingUids = [];
    for (const sub of submissionsList) {
      const uid = String(sub?.user_id || "").trim();
      if (!uid) continue;
      const needsLookup = !sub.student_name || !sub.student_class;
      if (needsLookup && !fetchedUserIdsRef.current.has(uid)) {
        fetchedUserIdsRef.current.add(uid);
        missingUids.push(uid);
      }
    }
    if (missingUids.length === 0) return;

    getUsersByIds(missingUids)
      .then((fetched) => {
        if (!fetched || Object.keys(fetched).length === 0) return;
        usersCacheRef.current = { ...usersCacheRef.current, ...fetched };
        setUsersCacheVersion((v) => v + 1);
      })
      .catch(() => {
        // Keep submissions readable with fallback IDs if user lookup fails
      });
  }, []);

  const triggerFlashHighlights = useCallback((diff) => {
    if (!diff || diff.newCount === 0) return;
    setFlashState({
      buckets: new Set(diff.changedBucketIndices),
      classes: new Set(diff.changedClassKeys),
      exams: new Set(diff.changedExamIds),
      students: new Set(diff.changedStudentIds)
    });
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      setFlashState({
        buckets: new Set(),
        classes: new Set(),
        exams: new Set(),
        students: new Set()
      });
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Real-time Firestore subscription with cleanup
  useEffect(() => {
    if (isUnassignedTeacher) {
      setDisplayedSubmissions([]);
      setPendingSubmissions(null);
      setPendingNewCount(0);
      setLoading(false);
      setStreamError("");
      return undefined;
    }

    let active = true;
    hasInitialSnapshotRef.current = false;
    prevDisplayedRef.current = [];
    setLoading(true);
    setStreamError("");

    const allowed =
      subjectsKey === "ALL" ? null : subjectsKey ? subjectsKey.split("|") : [];

    const unsubscribe = subscribeSubmissionsForAnalytics({
      allowedSubjects: allowed,
      onData: (nextList) => {
        if (!active) return;
        hydrateMissingLegacyUsers(nextList);

        if (!hasInitialSnapshotRef.current) {
          hasInitialSnapshotRef.current = true;
          prevDisplayedRef.current = nextList;
          setDisplayedSubmissions(nextList);
          setPendingSubmissions(null);
          setPendingNewCount(0);
          setLastUpdatedAt(new Date());
          setLoading(false);
          setStreamError("");
          return;
        }

        const diff = diffNewSubmissions(prevDisplayedRef.current, nextList, 3, {
          examsById: examsByIdRef.current,
          usersById: usersCacheRef.current
        });

        if (autoUpdateRef.current) {
          prevDisplayedRef.current = nextList;
          setDisplayedSubmissions(nextList);
          setPendingSubmissions(null);
          setPendingNewCount(0);
          setLastUpdatedAt(new Date());
          if (diff.newCount > 0) {
            setTickerItems(diff.tickerItems);
            triggerFlashHighlights(diff);
          }
        } else {
          setPendingSubmissions(nextList);
          setPendingNewCount(diff.newCount);
        }
      },
      onError: () => {
        if (!active) return;
        setLoading(false);
        setStreamError(
          "Mất kết nối luồng dữ liệu trực tiếp. Kiểm tra kết nối mạng hoặc quyền truy cập rồi kết nối lại."
        );
      }
    });

    return () => {
      active = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [
    isUnassignedTeacher,
    subjectsKey,
    reconnectKey,
    hydrateMissingLegacyUsers,
    triggerFlashHighlights
  ]);

  const applyPendingUpdates = useCallback(() => {
    if (!pendingSubmissions) return;
    const diff = diffNewSubmissions(prevDisplayedRef.current, pendingSubmissions, 3, {
      examsById: examsByIdRef.current,
      usersById: usersCacheRef.current
    });
    prevDisplayedRef.current = pendingSubmissions;
    setDisplayedSubmissions(pendingSubmissions);
    setPendingSubmissions(null);
    setPendingNewCount(0);
    setLastUpdatedAt(new Date());
    if (diff.newCount > 0) {
      setTickerItems(diff.tickerItems);
      triggerFlashHighlights(diff);
    }
  }, [pendingSubmissions, triggerFlashHighlights]);

  const handleToggleAutoUpdate = (checked) => {
    setAutoUpdate(checked);
    if (checked && pendingSubmissions) {
      const diff = diffNewSubmissions(prevDisplayedRef.current, pendingSubmissions, 3, {
        examsById: examsByIdRef.current,
        usersById: usersCacheRef.current
      });
      prevDisplayedRef.current = pendingSubmissions;
      setDisplayedSubmissions(pendingSubmissions);
      setPendingSubmissions(null);
      setPendingNewCount(0);
      setLastUpdatedAt(new Date());
      if (diff.newCount > 0) {
        setTickerItems(diff.tickerItems);
        triggerFlashHighlights(diff);
      }
    }
  };

  // Available options for filter dropdowns
  const subjectOptions = useMemo(() => {
    if (Array.isArray(assignedSubjects)) return assignedSubjects;
    return THPT_SUBJECTS;
  }, [assignedSubjects]);

  const gradeOptions = useMemo(() => {
    const hasThptQg = exams.some((e) => String(e.grade_level) === "thpt_qg");
    return GRADE_LEVELS.filter((g) => g.value !== "thpt_qg" || hasThptQg);
  }, [exams]);

  const examOptions = useMemo(() => {
    return (Array.isArray(exams) ? exams : []).filter((ex) => {
      if (Array.isArray(assignedSubjects) && !assignedSubjects.includes(ex.subject)) {
        return false;
      }
      if (subjectFilter !== "ALL" && ex.subject !== subjectFilter) return false;
      if (gradeFilter !== "ALL" && String(ex.grade_level || "12") !== gradeFilter) {
        return false;
      }
      return true;
    });
  }, [exams, assignedSubjects, subjectFilter, gradeFilter]);

  // Reset examFilter if selected exam is no longer in examOptions
  useEffect(() => {
    if (examFilter !== "ALL" && !examOptions.some((e) => e.id === examFilter)) {
      setExamFilter("ALL");
    }
  }, [examFilter, examOptions]);

  const classOptions = useMemo(() => {
    const set = new Set();
    let hasUnassigned = false;
    (Array.isArray(brand?.classList) ? brand.classList : []).forEach((c) => {
      const code = normalizeClassCode(c);
      if (code) set.add(code);
    });
    const uCache = usersCacheRef.current;
    displayedSubmissions.forEach((sub) => {
      const u = sub?.user_id ? uCache[sub.user_id] : null;
      const code = normalizeClassCode(sub?.student_class ?? u?.className ?? "");
      if (code) set.add(code);
      else hasUnassigned = true;
    });
    const sorted = Array.from(set).sort((a, b) =>
      a.localeCompare(b, "vi", { numeric: true })
    );
    return { classes: sorted, hasUnassigned };
  }, [brand?.classList, displayedSubmissions, usersCacheVersion]);

  // Main real-time analytics calculation via useMemo
  const analytics = useMemo(() => {
    return buildAnalyticsSnapshot(displayedSubmissions, {
      allowedSubjects: assignedSubjects,
      subject: subjectFilter,
      gradeLevel: gradeFilter,
      examId: examFilter,
      classCode: classFilter,
      examMode: examModeFilter,
      attemptMode,
      examsById,
      usersById: usersCacheRef.current
    });
  }, [
    displayedSubmissions,
    assignedSubjects,
    subjectFilter,
    gradeFilter,
    examFilter,
    classFilter,
    examModeFilter,
    attemptMode,
    examsById,
    usersCacheVersion
  ]);

  const hasActiveFilters =
    subjectFilter !== "ALL" ||
    gradeFilter !== "ALL" ||
    examFilter !== "ALL" ||
    classFilter !== "ALL" ||
    examModeFilter !== "ALL";

  const clearAllFilters = () => {
    setSubjectFilter("ALL");
    setGradeFilter("ALL");
    setExamFilter("ALL");
    setClassFilter("ALL");
    setExamModeFilter("ALL");
    setQuickClassFilter("");
    setStudentQuery("");
    setStudentChip("all");
    setStudentPage(1);
  };

  // Sortable class comparison rows
  const sortedClasses = useMemo(() => {
    const rows = analytics.byClass.slice();
    const { key, dir } = classSort;
    const mult = dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (key === "classLabel") {
        if (a.classKey === UNASSIGNED_CLASS_KEY) return 1;
        if (b.classKey === UNASSIGNED_CLASS_KEY) return -1;
        return a.classLabel.localeCompare(b.classLabel, "vi", { numeric: true }) * mult;
      }
      const av = Number(a[key] ?? -1);
      const bv = Number(b[key] ?? -1);
      return (av - bv) * mult;
    });
    return rows;
  }, [analytics.byClass, classSort]);

  const handleSortClass = (key) => {
    setClassSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "classLabel" ? "asc" : "desc" }
    );
  };

  // Filtered & paginated student rows
  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    return analytics.byStudent.filter((row) => {
      if (quickClassFilter && row.classKey !== quickClassFilter) return false;
      if (studentChip === "good" && (row.average ?? 0) < 8.0) return false;
      if (studentChip === "support" && (row.average ?? 10) >= 5.0) return false;
      if (studentChip === "violation" && row.violationCount <= 0) return false;
      if (q) {
        const hay = `${row.studentName} ${row.studentUsername} ${row.classLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [analytics.byStudent, quickClassFilter, studentChip, studentQuery]);

  const totalStudentPages = Math.max(1, Math.ceil(filteredStudents.length / studentPageSize));
  const safeStudentPage = Math.min(studentPage, totalStudentPages);
  const pagedStudents = useMemo(() => {
    const start = (safeStudentPage - 1) * studentPageSize;
    return filteredStudents.slice(start, start + studentPageSize);
  }, [filteredStudents, safeStudentPage, studentPageSize]);

  useEffect(() => {
    setStudentPage(1);
  }, [studentQuery, studentChip, quickClassFilter, studentPageSize]);

  const handleExportExcel = async () => {
    if (exporting || analytics.activeCount === 0) return;
    setExporting(true);
    try {
      const XLSX = await import("xlsx");
      const sheets = buildExcelSheetsData(analytics);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(sheets.So_sanh_theo_lop),
        "So_sanh_theo_lop"
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(sheets.Thong_ke_theo_de),
        "Thong_ke_theo_de"
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(sheets.Danh_sach_thi_sinh),
        "Danh_sach_thi_sinh"
      );
      const stamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `Phan_tich_pho_diem_${stamp}.xlsx`);
      toast.success("Đã xuất tệp báo cáo phổ điểm Excel gồm 3 bảng dữ liệu.");
    } catch {
      toast.error("Không thể xuất tệp Excel lúc này. Thử lại sau ít giây.");
    } finally {
      setExporting(false);
    }
  };

  const { kpis, histogram, partBreakdown } = analytics;
  const maxBar = Math.max(1, histogram.maxBucketCount);

  return (
    <div className="stack-lg">
      {/* Page Header & Real-Time Stream Bar */}
      <header className="analytics-header surface-card stack-md">
        <div className="analytics-header-top">
          <div className="stack-xs">
            <div className="row-wrap">
              <h1 className="page-title">Phân tích phổ điểm</h1>
              {!isUnassignedTeacher && !streamError ? (
                <span className="analytics-live-badge" role="status">
                  <span
                    className={`analytics-live-dot ${autoUpdate ? "is-active" : "is-paused"}`}
                    aria-hidden="true"
                  />
                  <span>Trực tiếp · Tự động cập nhật bài nộp mới</span>
                </span>
              ) : null}
            </div>
            <p className="page-sub">
              Tổng hợp phổ điểm, năng lực 3 phần GDPT 2018 và so sánh kết quả theo lớp, đề thi và thí sinh.
              {lastUpdatedAt ? (
                <span className="analytics-updated-at num">
                  {" "}
                  · Cập nhật lúc {TIME_FORMATTER.format(lastUpdatedAt)}
                </span>
              ) : null}
            </p>
          </div>

          <div className="analytics-header-actions">
            {!isUnassignedTeacher ? (
              <label className="analytics-toggle">
                <input
                  type="checkbox"
                  checked={autoUpdate}
                  onChange={(e) => handleToggleAutoUpdate(e.target.checked)}
                />
                <span className="analytics-toggle-track" aria-hidden="true">
                  <span className="analytics-toggle-thumb" />
                </span>
                <span className="analytics-toggle-label">
                  Tự động cập nhật khi có bài nộp mới
                </span>
              </label>
            ) : null}

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleExportExcel}
              disabled={exporting || analytics.activeCount === 0}
              aria-busy={exporting ? "true" : undefined}
            >
              <DownloadIcon size={16} />
              <span>{exporting ? "Đang xuất tệp…" : "Xuất báo cáo Excel"}</span>
            </button>
          </div>
        </div>

        {/* Pending buffer banner when auto-update is paused */}
        {!autoUpdate && pendingNewCount > 0 ? (
          <div className="analytics-pending-bar" role="status" aria-live="polite">
            <span className="num">
              Có {pendingNewCount} bài nộp mới đang chờ hiển thị
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={applyPendingUpdates}
            >
              <RefreshCwIcon size={14} />
              <span>Cập nhật ngay</span>
            </button>
          </div>
        ) : null}

        {/* Non-intrusive live ticker for recent submissions */}
        <div
          className={`analytics-ticker ${tickerItems.length > 0 ? "has-items" : ""}`}
          role="status"
          aria-live="polite"
        >
          {tickerItems.length > 0 ? (
            <ul className="analytics-ticker-list">
              {tickerItems.map((item) => (
                <li key={item.id} className="analytics-ticker-item">
                  <span className="analytics-ticker-dot" aria-hidden="true" />
                  <span>
                    Vừa nộp bài: <strong>{item.resolved_student_name}</strong> ({item.resolved_class_label}) ·{" "}
                    {item.resolved_exam_title} ·{" "}
                    <strong className="num">{formatScore(item.score)} điểm</strong>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      {/* State 1: Unassigned teacher */}
      {isUnassignedTeacher ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Tài khoản chưa được phân công bộ môn"
          description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi theo dõi phổ điểm và bài nộp của thí sinh."
        />
      ) : streamError ? (
        /* State 2: Stream error */
        <div className="state-box state-box-error" role="alert">
          <div className="state-icon is-error">
            <AlertTriangleIcon size={24} />
          </div>
          <h2 className="state-title">Mất kết nối luồng dữ liệu trực tiếp</h2>
          <p className="state-desc">{streamError}</p>
          <div className="state-action">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setReconnectKey((k) => k + 1)}
            >
              <RefreshCwIcon size={16} />
              <span>Kết nối lại</span>
            </button>
          </div>
        </div>
      ) : loading ? (
        /* State 3: Loading skeleton */
        <AnalyticsSkeleton />
      ) : (
        <>
          {/* Multi-dimensional filter bar */}
          <section className="surface-card stack-sm" aria-label="Bộ lọc phân tích phổ điểm">
            <div className="analytics-filter-grid">
              <div className="field">
                <label className="field-label" htmlFor="an-filter-subject">
                  Bộ môn
                </label>
                <select
                  id="an-filter-subject"
                  className="field-select"
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                >
                  {subjectOptions.length !== 1 ? (
                    <option value="ALL">
                      {teacherOnly ? "Tất cả bộ môn phụ trách" : "Tất cả môn"}
                    </option>
                  ) : null}
                  {subjectOptions.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="an-filter-grade">
                  Khối lớp
                </label>
                <select
                  id="an-filter-grade"
                  className="field-select"
                  value={gradeFilter}
                  onChange={(e) => setGradeFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả khối</option>
                  {gradeOptions.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="an-filter-exam">
                  Đề thi
                </label>
                <select
                  id="an-filter-exam"
                  className="field-select"
                  value={examFilter}
                  onChange={(e) => setExamFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả đề thi</option>
                  {examOptions.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="an-filter-class">
                  Lớp học
                </label>
                <select
                  id="an-filter-class"
                  className="field-select"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả lớp</option>
                  {classOptions.classes.map((c) => (
                    <option key={c} value={c}>
                      Lớp {c}
                    </option>
                  ))}
                  {classOptions.hasUnassigned ? (
                    <option value={UNASSIGNED_CLASS_KEY}>{UNASSIGNED_CLASS_LABEL}</option>
                  ) : null}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="an-filter-mode">
                  Hình thức đề
                </label>
                <select
                  id="an-filter-mode"
                  className="field-select"
                  value={examModeFilter}
                  onChange={(e) => setExamModeFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả hình thức</option>
                  <option value="official">Thi chính thức</option>
                  <option value="practice">Luyện tập</option>
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="an-filter-attempt">
                  Quy tắc tính lượt thi
                </label>
                <select
                  id="an-filter-attempt"
                  className="field-select"
                  value={attemptMode}
                  onChange={(e) => setAttemptMode(e.target.value)}
                >
                  <option value="best">Lấy điểm cao nhất mỗi học sinh</option>
                  <option value="all">Tính toàn bộ lượt nộp</option>
                </select>
              </div>
            </div>

            {hasActiveFilters ? (
              <div className="analytics-filter-footer">
                <span className="page-sub num">
                  Đang hiển thị {analytics.activeCount} lượt tính điểm từ {analytics.rawCount} bài nộp khớp bộ lọc.
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={clearAllFilters}
                >
                  <XIcon size={14} />
                  <span>Xóa bộ lọc</span>
                </button>
              </div>
            ) : null}
          </section>

          {/* Empty state: no submissions at all vs filtered empty */}
          {displayedSubmissions.length === 0 ? (
            <EmptyState
              icon={<BarChartIcon size={24} />}
              title="Chưa có bài nộp nào trong phạm vi theo dõi"
              description="Khi thí sinh hoàn thành và nộp bài, phổ điểm và bảng so sánh sẽ tự động cập nhật trực tiếp tại đây."
            />
          ) : analytics.activeCount === 0 ? (
            <EmptyState
              icon={<BarChartIcon size={24} />}
              title="Không có bài nộp nào khớp bộ lọc hiện tại"
              description="Điều chỉnh tiêu chí bộ môn, khối, đề thi hoặc lớp học để xem dữ liệu phổ điểm."
              action={
                <button type="button" className="btn btn-secondary" onClick={clearAllFilters}>
                  <XIcon size={15} />
                  <span>Xóa bộ lọc</span>
                </button>
              }
            />
          ) : (
            <>
              {/* 5 KPI Cards */}
              <section className="analytics-kpi-grid" aria-label="Chỉ số tổng quan phổ điểm">
                <article className="surface-card analytics-kpi-card">
                  <span className="analytics-kpi-label">Thí sinh dự thi</span>
                  <strong className="analytics-kpi-value num">{kpis.uniqueStudents}</strong>
                  <span className="analytics-kpi-sub num">
                    {kpis.totalRawSubmissions} lượt nộp
                    {attemptMode === "best" && kpis.attemptCount !== kpis.totalRawSubmissions
                      ? ` · ${kpis.attemptCount} lượt cao nhất`
                      : ""}
                  </span>
                </article>

                <article className="surface-card analytics-kpi-card">
                  <span className="analytics-kpi-label">Điểm trung bình</span>
                  <strong className="analytics-kpi-value num">{formatScore(kpis.average)}</strong>
                  <span className="analytics-kpi-sub num">
                    Trung vị {formatScore(kpis.median)} · Độ lệch chuẩn {formatScore(kpis.stdDev)}
                  </span>
                </article>

                <article className="surface-card analytics-kpi-card">
                  <span className="analytics-kpi-label">Tỷ lệ đạt (≥ 5,0)</span>
                  <strong className="analytics-kpi-value num is-success">
                    {formatPercent(kpis.passRate)}
                  </strong>
                  <span className="analytics-kpi-sub num">
                    {kpis.passCount} / {kpis.attemptCount} lượt đạt yêu cầu
                  </span>
                </article>

                <article className="surface-card analytics-kpi-card">
                  <span className="analytics-kpi-label">Tỷ lệ giỏi (≥ 8,0)</span>
                  <strong className="analytics-kpi-value num is-accent">
                    {formatPercent(kpis.goodRate)}
                  </strong>
                  <span className="analytics-kpi-sub num">
                    {kpis.goodCount} lượt đạt từ 8,0 trở lên
                  </span>
                </article>

                <article className="surface-card analytics-kpi-card">
                  <span className="analytics-kpi-label">Biên độ điểm &amp; Kỷ luật phòng thi</span>
                  <strong className="analytics-kpi-value num">
                    {formatScore(kpis.maxScore)} – {formatScore(kpis.minScore)}
                  </strong>
                  <span className="analytics-kpi-sub num">
                    {kpis.violationSubmissions} lượt vi phạm · {kpis.autoSubmittedCount} tự thu bài
                  </span>
                </article>
              </section>

              {/* Row 2: 10-Bucket SVG Histogram + 3-Part GDPT 2018 Breakdown */}
              <div className="analytics-charts-grid">
                {/* Block 1: 10-Bucket THPT Score Distribution Histogram */}
                <section className="az-card stack-md" aria-labelledby="analytics-hist-title">
                  <div className="az-card-head">
                    <div className="stack-xs">
                      <h2 id="analytics-hist-title">Phổ điểm 10 mức chuẩn THPT</h2>
                      <p className="page-sub">
                        Phân bố số lượng và tỷ lệ bài nộp trên thang điểm 10 (đánh dấu cột chứa Điểm TB).
                      </p>
                    </div>
                  </div>

                  <div className="analytics-svg-wrap">
                    <svg
                      viewBox="0 0 640 240"
                      className="analytics-histogram-svg"
                      role="img"
                      aria-label={`Biểu đồ phổ điểm 10 mức cho ${histogram.total} bài nộp, điểm trung bình ${formatScore(kpis.average)}`}
                    >
                      <title>Biểu đồ phổ điểm 10 mức chuẩn THPT</title>
                      {/* Horizontal gridlines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                        const y = 196 - ratio * 150;
                        return (
                          <line
                            key={ratio}
                            x1="16"
                            y1={y}
                            x2="624"
                            y2={y}
                            className="analytics-grid-line"
                          />
                        );
                      })}

                      {histogram.buckets.map((bucket, idx) => {
                        const slotW = 60.8;
                        const barW = 40;
                        const x = 16 + idx * slotW + (slotW - barW) / 2;
                        const barH =
                          bucket.count > 0 ? Math.max(6, (bucket.count / maxBar) * 148) : 2;
                        const y = 196 - barH;
                        const isAvg = idx === histogram.averageBucketIndex;
                        const isFlash = flashState.buckets.has(idx);
                        const toneClass =
                          idx < 5
                            ? "is-below"
                            : idx >= 8
                              ? "is-high"
                              : "is-mid";

                        return (
                          <g key={bucket.label} className="analytics-bar-group">
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={barH}
                              rx="4"
                              className={`analytics-bar ${toneClass} ${isAvg ? "is-avg" : ""} ${isFlash ? "is-flash" : ""}`}
                            >
                              <title>
                                {bucket.label}: {bucket.count} bài ({formatPercent(bucket.percent)})
                              </title>
                            </rect>

                            {bucket.count > 0 ? (
                              <>
                                <text
                                  x={x + barW / 2}
                                  y={Math.max(14, y - 16)}
                                  textAnchor="middle"
                                  className="analytics-bar-count num"
                                >
                                  {bucket.count}
                                </text>
                                <text
                                  x={x + barW / 2}
                                  y={Math.max(26, y - 4)}
                                  textAnchor="middle"
                                  className="analytics-bar-pct num"
                                >
                                  {PERCENT_FORMATTER.format(bucket.percent)}%
                                </text>
                              </>
                            ) : null}

                            {isAvg ? (
                              <text
                                x={x + barW / 2}
                                y="232"
                                textAnchor="middle"
                                className="analytics-avg-marker"
                              >
                                TB
                              </text>
                            ) : null}

                            <text
                              x={x + barW / 2}
                              y="214"
                              textAnchor="middle"
                              className="analytics-axis-label num"
                            >
                              {bucket.label}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Screen-reader accessible summary of histogram */}
                  <div className="sr-only">
                    <table>
                      <caption>Bảng dữ liệu phổ điểm 10 mức</caption>
                      <thead>
                        <tr>
                          <th>Mức điểm</th>
                          <th>Số bài</th>
                          <th>Tỷ lệ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {histogram.buckets.map((b) => (
                          <tr key={b.label}>
                            <td>{b.label}</td>
                            <td>{b.count}</td>
                            <td>{formatPercent(b.percent)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* 5-tier stacked summary bar */}
                  <div className="stack-xs">
                    <div className="analytics-tier-bar" aria-hidden="true">
                      {histogram.tiers.map((t) =>
                        t.percent > 0 ? (
                          <span
                            key={t.key}
                            className={`analytics-tier-seg tone-${t.tone}`}
                            style={{ width: `${t.percent}%` }}
                            title={`${t.label}: ${t.count} (${formatPercent(t.percent)})`}
                          />
                        ) : null
                      )}
                    </div>
                    <div className="analytics-tier-legend">
                      {histogram.tiers.map((t) => (
                        <div key={t.key} className="analytics-tier-item">
                          <span className={`analytics-tier-swatch tone-${t.tone}`} aria-hidden="true" />
                          <span className="analytics-tier-name">{t.label}</span>
                          <strong className="num">{t.count}</strong>
                          <span className="page-sub num">({formatPercent(t.percent)})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>

                {/* Block 2: GDPT 2018 3-Part Breakdown */}
                <section className="az-card stack-md" aria-labelledby="analytics-parts-title">
                  <div className="stack-xs">
                    <h2 id="analytics-parts-title">Năng lực theo 3 phần GDPT 2018</h2>
                    <p className="page-sub">
                      Điểm trung bình đạt được và tỷ lệ hoàn thành của từng phần cấu trúc đề thi.
                    </p>
                  </div>

                  <div className="stack-md">
                    {partBreakdown.parts.map((part) => {
                      const hasData = part.completionRate !== null;
                      const isWeakest =
                        hasData &&
                        partBreakdown.weakestPart &&
                        partBreakdown.weakestPart.key === part.key;
                      return (
                        <div key={part.key} className="analytics-part-row stack-xs">
                          <div className="analytics-part-head">
                            <div>
                              <strong>
                                {part.partLabel} · {part.title}
                              </strong>
                              {isWeakest ? (
                                <span className="tag tag-warning analytics-part-badge">
                                  Mất điểm nhiều nhất
                                </span>
                              ) : null}
                            </div>
                            <span className="num analytics-part-metric">
                              {hasData ? (
                                <>
                                  <strong>{formatPercent(part.completionRate)}</strong>
                                  <span className="page-sub">
                                    {" "}
                                    ({formatScore(part.avgEarned)} / {formatScore(part.avgMax)} đ)
                                  </span>
                                </>
                              ) : (
                                <span className="page-sub">Chưa có dữ liệu phần này</span>
                              )}
                            </span>
                          </div>
                          <div
                            className="analytics-progress-track"
                            role="progressbar"
                            aria-label={`Tỷ lệ hoàn thành ${part.partLabel}`}
                            aria-valuenow={hasData ? Math.round(part.completionRate) : 0}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className={`analytics-progress-fill ${isWeakest ? "is-warning" : ""}`}
                              style={{ width: `${hasData ? part.completionRate : 0}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {partBreakdown.weakestPart ? (
                    <div className="surface-card analytics-weakest-callout">
                      <p className="page-sub">
                        <strong>Nhận định nhanh:</strong> Học sinh đang mất điểm nhiều nhất ở{" "}
                        <strong>
                          {partBreakdown.weakestPart.partLabel} · {partBreakdown.weakestPart.title}
                        </strong>{" "}
                        với tỷ lệ hoàn thành trung bình{" "}
                        <strong className="num">
                          {formatPercent(partBreakdown.weakestPart.completionRate)}
                        </strong>{" "}
                        trên {partBreakdown.weakestPart.submissionCount} bài nộp có cấu trúc này.
                      </p>
                    </div>
                  ) : null}
                </section>
              </div>

              {/* Block 3: Class Comparison Table */}
              <section className="az-card stack-md" aria-labelledby="analytics-class-title">
                <div className="az-card-head">
                  <div className="stack-xs">
                    <h2 id="analytics-class-title">So sánh theo lớp</h2>
                    <p className="page-sub">
                      Chọn tên một lớp để lọc nhanh danh sách thí sinh bên dưới; bấm tiêu đề cột để sắp xếp.
                    </p>
                  </div>
                  {quickClassFilter ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setQuickClassFilter("")}
                    >
                      <XIcon size={14} />
                      <span>Bỏ lọc lớp {quickClassFilter === UNASSIGNED_CLASS_KEY ? UNASSIGNED_CLASS_LABEL : quickClassFilter}</span>
                    </button>
                  ) : null}
                </div>

                <div className="table-wrapper">
                  <table className="data-table">
                    <thead>
                      <tr>
                        {[
                          { key: "classLabel", label: "Lớp", align: "" },
                          { key: "uniqueStudents", label: "Thí sinh dự thi", align: "cell-num" },
                          { key: "attemptCount", label: "Số lượt nộp", align: "cell-num" },
                          { key: "average", label: "Điểm TB", align: "cell-num" },
                          { key: "median", label: "Trung vị", align: "cell-num" },
                          { key: "maxScore", label: "Cao nhất", align: "cell-num" },
                          { key: "minScore", label: "Thấp nhất", align: "cell-num" },
                          { key: "passRate", label: "Tỷ lệ đạt (≥ 5,0)", align: "cell-num" },
                          { key: "goodRate", label: "Tỷ lệ giỏi (≥ 8,0)", align: "cell-num" }
                        ].map((col) => {
                          const isSorted = classSort.key === col.key;
                          return (
                            <th
                              key={col.key}
                              className={col.align}
                              aria-sort={
                                isSorted
                                  ? classSort.dir === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                            >
                              <button
                                type="button"
                                className="analytics-sort-btn"
                                onClick={() => handleSortClass(col.key)}
                              >
                                <span>{col.label}</span>
                                <span className="analytics-sort-ind" aria-hidden="true">
                                  {isSorted ? (classSort.dir === "asc" ? "↑" : "↓") : "↕"}
                                </span>
                              </button>
                            </th>
                          );
                        })}
                        <th>Phân bổ mức điểm</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedClasses.map((row) => {
                        const isSelected = quickClassFilter === row.classKey;
                        const isFlash = flashState.classes.has(row.classKey);
                        return (
                          <tr
                            key={row.classKey}
                            className={`${isSelected ? "is-selected-row" : ""} ${isFlash ? "is-flash-row" : ""}`}
                          >
                            <td>
                              <button
                                type="button"
                                className={`analytics-class-pick ${isSelected ? "is-active" : ""}`}
                                aria-pressed={isSelected}
                                aria-label={`Lọc danh sách thí sinh theo lớp ${row.classLabel}`}
                                onClick={() =>
                                  setQuickClassFilter((prev) =>
                                    prev === row.classKey ? "" : row.classKey
                                  )
                                }
                              >
                                {row.classLabel}
                              </button>
                            </td>
                            <td className="cell-num">{row.uniqueStudents}</td>
                            <td className="cell-num">{row.attemptCount}</td>
                            <td className="cell-num">
                              <strong>{formatScore(row.average)}</strong>
                            </td>
                            <td className="cell-num">{formatScore(row.median)}</td>
                            <td className="cell-num">{formatScore(row.maxScore)}</td>
                            <td className="cell-num">{formatScore(row.minScore)}</td>
                            <td className="cell-num">{formatPercent(row.passRate)}</td>
                            <td className="cell-num">{formatPercent(row.goodRate)}</td>
                            <td>
                              <div
                                className="analytics-mini-tier"
                                title={row.tiers
                                  .map((t) => `${t.label}: ${t.count} (${formatPercent(t.percent)})`)
                                  .join(" · ")}
                              >
                                {row.tiers.map((t) =>
                                  t.percent > 0 ? (
                                    <span
                                      key={t.key}
                                      className={`analytics-tier-seg tone-${t.tone}`}
                                      style={{ width: `${t.percent}%` }}
                                    />
                                  ) : null
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Block 4A: Exam Analysis Table */}
              <section className="az-card stack-md" aria-labelledby="analytics-exam-title">
                <div className="stack-xs">
                  <h2 id="analytics-exam-title">Phân tích theo đề</h2>
                  <p className="page-sub">
                    Hiệu quả từng đề thi theo điểm trung bình, tỷ lệ đạt và mức độ hoàn thành 3 phần GDPT 2018.
                  </p>
                </div>

                <div className="table-wrapper">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Tên đề thi</th>
                        <th>Bộ môn &amp; Khối</th>
                        <th className="cell-num">Số lớp tham gia</th>
                        <th className="cell-num">Số thí sinh</th>
                        <th className="cell-num">Điểm TB</th>
                        <th className="cell-num">Trung vị</th>
                        <th className="cell-num">Tỷ lệ đạt (≥ 5,0)</th>
                        <th className="cell-num">Hoàn thành P.I / P.II / P.III</th>
                        <th className="cell-end">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.byExam.map((row) => {
                        const isFlash = flashState.exams.has(row.examId);
                        const p1 =
                          row.partCompletion.multiple_choice !== null
                            ? `${PERCENT_FORMATTER.format(row.partCompletion.multiple_choice)}%`
                            : "—";
                        const p2 =
                          row.partCompletion.true_false !== null
                            ? `${PERCENT_FORMATTER.format(row.partCompletion.true_false)}%`
                            : "—";
                        const p3 =
                          row.partCompletion.short_answer !== null
                            ? `${PERCENT_FORMATTER.format(row.partCompletion.short_answer)}%`
                            : "—";

                        return (
                          <tr key={row.examId} className={isFlash ? "is-flash-row" : ""}>
                            <td>
                              <strong>{row.title}</strong>
                            </td>
                            <td>
                              <div className="row-wrap">
                                {row.subject ? <span className="tag">{row.subject}</span> : null}
                                <span className="tag tag-accent">
                                  {getGradeLabel(row.gradeLevel)}
                                </span>
                              </div>
                            </td>
                            <td className="cell-num">{row.classCount}</td>
                            <td className="cell-num">{row.uniqueStudents}</td>
                            <td className="cell-num">
                              <strong>{formatScore(row.average)}</strong>
                            </td>
                            <td className="cell-num">{formatScore(row.median)}</td>
                            <td className="cell-num">{formatPercent(row.passRate)}</td>
                            <td className="cell-num">
                              {p1} / {p2} / {p3}
                            </td>
                            <td className="cell-end">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                aria-label={`Mở bảng điểm chi tiết cho đề ${row.title}`}
                                onClick={() => navigate(`${portalBase}/exams/${row.examId}/stats`)}
                              >
                                <BarChartIcon size={14} />
                                <span>Mở bảng điểm chi tiết</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Block 4B: Student Lookup Table */}
              <section className="az-card stack-md" aria-labelledby="analytics-student-title">
                <div className="az-card-head">
                  <div className="stack-xs">
                    <h2 id="analytics-student-title">Tra cứu thí sinh</h2>
                    <p className="page-sub num">
                      Hiển thị {filteredStudents.length} thí sinh
                      {quickClassFilter
                        ? ` thuộc lớp ${quickClassFilter === UNASSIGNED_CLASS_KEY ? UNASSIGNED_CLASS_LABEL : quickClassFilter}`
                        : ""}
                      .
                    </p>
                  </div>

                  <div className="analytics-student-search">
                    <label className="sr-only" htmlFor="an-student-search">
                      Tìm kiếm thí sinh theo họ tên, mã tài khoản hoặc lớp
                    </label>
                    <div className="field-control">
                      <span className="field-leading-icon" aria-hidden="true">
                        <SearchIcon size={16} />
                      </span>
                      <input
                        id="an-student-search"
                        type="search"
                        className="field-input has-leading-icon"
                        placeholder="VD: Nguyễn Văn An, hs12a1_01..."
                        value={studentQuery}
                        onChange={(e) => setStudentQuery(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Quick Filter Chips */}
                <div className="analytics-chip-row" role="group" aria-label="Lọc nhanh nhóm thí sinh">
                  {[
                    { id: "all", label: "Tất cả thí sinh" },
                    { id: "good", label: "Nhóm điểm giỏi (≥ 8,0)" },
                    { id: "support", label: "Nhóm cần hỗ trợ (< 5,0)" },
                    { id: "violation", label: "Có vi phạm phòng thi" }
                  ].map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      className={`analytics-chip ${studentChip === chip.id ? "is-active" : ""}`}
                      aria-pressed={studentChip === chip.id}
                      onClick={() => setStudentChip(chip.id)}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {filteredStudents.length === 0 ? (
                  <EmptyState
                    icon={<SearchIcon size={22} />}
                    title="Không tìm thấy thí sinh phù hợp"
                    description="Thử từ khóa khác hoặc bỏ bớt tiêu chí lọc nhanh."
                    action={
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setStudentQuery("");
                          setStudentChip("all");
                          setQuickClassFilter("");
                        }}
                      >
                        <XIcon size={14} />
                        <span>Xóa bộ lọc</span>
                      </button>
                    }
                  />
                ) : (
                  <>
                    <div className="table-wrapper">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Họ và tên</th>
                            <th>Mã tài khoản</th>
                            <th>Lớp</th>
                            <th className="cell-num">Số đề đã làm</th>
                            <th className="cell-num">Điểm TB</th>
                            <th className="cell-num">Cao nhất</th>
                            <th className="cell-num">Thấp nhất</th>
                            <th className="cell-num">Số vi phạm</th>
                            <th className="cell-end">Nộp gần nhất</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedStudents.map((row) => {
                            const isFlash = flashState.students.has(row.userId);
                            return (
                              <tr key={row.userId} className={isFlash ? "is-flash-row" : ""}>
                                <td>
                                  <strong>{row.studentName}</strong>
                                </td>
                                <td className="num">{row.studentUsername || "—"}</td>
                                <td>
                                  <span className="tag">{row.classLabel}</span>
                                </td>
                                <td className="cell-num">{row.examCount}</td>
                                <td className="cell-num">
                                  <strong>{formatScore(row.average)}</strong>
                                </td>
                                <td className="cell-num">{formatScore(row.maxScore)}</td>
                                <td className="cell-num">{formatScore(row.minScore)}</td>
                                <td className="cell-num">
                                  {row.violationCount > 0 ? (
                                    <span className="tag tag-warning num">
                                      {row.violationCount}
                                    </span>
                                  ) : (
                                    <span className="page-sub num">0</span>
                                  )}
                                </td>
                                <td className="cell-end cell-num">
                                  {formatDateTime(row.latestSubmittedAt)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination bar */}
                    <div className="analytics-pagination">
                      <div className="row-wrap">
                        <label htmlFor="an-page-size" className="page-sub">
                          Số dòng mỗi trang
                        </label>
                        <select
                          id="an-page-size"
                          className="field-select analytics-page-size-select"
                          value={studentPageSize}
                          onChange={(e) => setStudentPageSize(Number(e.target.value))}
                        >
                          <option value={25}>25</option>
                          <option value={50}>50</option>
                        </select>
                      </div>

                      <div className="row-wrap">
                        <span className="page-sub num">
                          Trang {safeStudentPage} / {totalStudentPages}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={safeStudentPage <= 1}
                          aria-label="Chuyển về trang trước danh sách thí sinh"
                          onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeftIcon size={14} />
                          <span>Trang trước</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={safeStudentPage >= totalStudentPages}
                          aria-label="Chuyển sang trang tiếp theo danh sách thí sinh"
                          onClick={() =>
                            setStudentPage((p) => Math.min(totalStudentPages, p + 1))
                          }
                        >
                          <span>Trang sau</span>
                          <ChevronRightIcon size={14} />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
