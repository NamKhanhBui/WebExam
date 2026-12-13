import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { listMySubmissions } from "../../services/firebaseApi";
import {
  isStudentEligibleForExam,
  parseIsoTimestampMs,
  formatSessionDateTimeVi
} from "../../../api/_examLogic.js";
import { getGradeLabel } from "../../constants/thpt2018";
import {
  FileEditIcon,
  ClockHistoryIcon,
  BookOpenIcon,
  ChevronRightIcon
} from "../../components/Icons";
import { EmptyState, ErrorState, TableSkeleton } from "../../components/Feedback";

function formatTodayVi() {
  try {
    const now = new Date();
    const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "long" }).format(now);
    const day = String(now.getDate()).padStart(2, "0");
    const month = String(now.getMonth() + 1).padStart(2, "0");
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${day}/${month}`;
  } catch {
    return "Hôm nay";
  }
}

export function StudentOverview({ exams, examsLoading, examsError, onRetryExams }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [mySubs, setMySubs] = useState([]);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;
    if (!user?.id) {
      setLoadingSubs(false);
      return;
    }
    setLoadingSubs(true);
    listMySubmissions(user.id)
      .then((list) => {
        if (active) setMySubs(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (active) setMySubs([]);
      })
      .finally(() => {
        if (active) setLoadingSubs(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const displayName = user?.full_name || user?.username || "Học sinh";
  const scoredSubs = mySubs.filter((s) => s.score !== null && s.score !== undefined);
  const avgScore =
    scoredSubs.length > 0
      ? (
          scoredSubs.reduce((acc, s) => acc + Number(s.score || 0), 0) / scoredSubs.length
        ).toFixed(2)
      : "—";
  const bestScore =
    scoredSubs.length > 0
      ? Math.max(...scoredSubs.map((s) => Number(s.score || 0))).toFixed(2)
      : "—";

  const attemptsByExam = {};
  mySubs.forEach((s) => {
    if (s.exam_id) attemptsByExam[s.exam_id] = (attemptsByExam[s.exam_id] || 0) + 1;
  });
  const attemptedSet = new Set(Object.keys(attemptsByExam));
  const eligibleExams = exams.filter((ex) => isStudentEligibleForExam(ex, user?.class_name));
  const pendingExams = eligibleExams.filter((ex) => !attemptedSet.has(ex.id));
  const todoExams = (pendingExams.length > 0 ? pendingExams : eligibleExams).slice(0, 4);

  const getQuickSessionState = (ex) => {
    const startMs = parseIsoTimestampMs(ex?.start_at);
    const endMs = parseIsoTimestampMs(ex?.end_at);
    const maxAttempts = Math.max(0, Math.floor(Number(ex?.max_attempts) || 0));
    const used = attemptsByExam[ex?.id] || 0;
    if (startMs !== null && nowMs < startMs) {
      return {
        canTake: false,
        needsPin: false,
        label: "Chưa tới giờ",
        note: `Mở lúc ${formatSessionDateTimeVi(ex.start_at)}`
      };
    }
    if (endMs !== null && nowMs > endMs) {
      return { canTake: false, needsPin: false, label: "Đã đóng", note: "Đã đóng ca thi" };
    }
    if (maxAttempts > 0 && used >= maxAttempts) {
      return {
        canTake: false,
        needsPin: false,
        label: "Hết lượt",
        note: `Đã làm ${used}/${maxAttempts} lượt`
      };
    }
    if (ex?.has_access_code) {
      return {
        canTake: true,
        needsPin: true,
        label: "Nhập mã PIN",
        note: "Yêu cầu Mã PIN phòng thi"
      };
    }
    return {
      canTake: true,
      needsPin: false,
      label: used > 0 ? "Làm lại" : "Làm bài",
      note: ""
    };
  };

  const examById = {};
  exams.forEach((ex) => {
    examById[ex.id] = ex;
  });

  const recentSubs = mySubs
    .slice()
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 4);

  return (
    <div className="stack-lg">
      {/* Greeting Header */}
      <section className="az-greeting" aria-labelledby="student-greeting">
        <h1 id="student-greeting" className="az-greeting-title">
          Xin chào, {displayName}
        </h1>
        <p className="az-greeting-sub">
          {formatTodayVi()} · Bạn có{" "}
          <span className="num">{examsLoading ? "…" : pendingExams.length}</span> đề chưa làm và{" "}
          <span className="num">{loadingSubs ? "…" : mySubs.length}</span> lượt đã hoàn thành
        </p>
      </section>

      {/* 3-Column Bento Grid */}
      <section className="az-bento-3" aria-label="Tổng quan học tập">
        {/* Card 1: Cần làm */}
        <div className="az-card stack-md">
          <div className="az-card-head">
            <div className="row-wrap">
              <h2>Cần làm</h2>
              <span className="az-count-pill num">
                {examsLoading ? "…" : pendingExams.length || exams.length}
              </span>
            </div>
            <Link to="/student/exams" className="az-link-more">
              <span>Xem tất cả</span>
              <ChevronRightIcon size={15} />
            </Link>
          </div>

          {examsLoading ? (
            <TableSkeleton rows={3} cols={2} />
          ) : examsError ? (
            <ErrorState message={examsError} onRetry={onRetryExams} />
          ) : todoExams.length === 0 ? (
            <EmptyState
              icon={<BookOpenIcon size={22} />}
              title="Chưa có đề thi nào đang mở"
              description="Giáo viên bộ môn hiện chưa phát hành đề kiểm tra mới."
            />
          ) : (
            <div className="az-task-list">
              {todoExams.map((ex, idx) => {
                const session = getQuickSessionState(ex);
                return (
                  <div key={ex.id} className="az-task-row">
                    <span
                      className={`az-task-icon ${idx === 0 ? "is-amber" : "is-blue"}`}
                      aria-hidden="true"
                    >
                      <FileEditIcon size={18} />
                    </span>
                    <div className="az-task-body">
                      <strong className="az-task-title" title={ex.title}>
                        {ex.title}
                      </strong>
                      <span className="az-task-meta num">
                        {ex.subject || "Toán"} · {getGradeLabel(ex.grade_level)} · {ex.duration}{" "}
                        phút{session.note ? ` · ${session.note}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="az-pill-btn"
                      disabled={!session.canTake}
                      onClick={() =>
                        session.needsPin
                          ? navigate("/student/exams")
                          : navigate(`/student/exams/${ex.id}/take`)
                      }
                    >
                      {session.label}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Card 2: Tự ôn luyện 3 bước */}
        <div className="az-card az-steps-card">
          <div className="stack-xs">
            <h2>Tự luyện chuẩn 2018</h2>
            <p className="page-sub">Luyện đề trực tuyến theo 3 bước gọn trên Phiếu trả lời.</p>
          </div>

          <ol className="az-step-list">
            <li className="az-step-item">
              <span className="az-step-num num" aria-hidden="true">
                1
              </span>
              <div className="az-step-copy">
                <strong>Chọn khối lớp</strong>
                <span>Khối 10, 11, 12 hoặc Ôn thi TN THPT</span>
              </div>
            </li>
            <li className="az-step-item">
              <span className="az-step-num num" aria-hidden="true">
                2
              </span>
              <div className="az-step-copy">
                <strong>Chọn môn và đề thi</strong>
                <span>Đủ 3 phần: 4 lựa chọn, Đúng/Sai và Trả lời ngắn</span>
              </div>
            </li>
            <li className="az-step-item">
              <span className="az-step-num num" aria-hidden="true">
                3
              </span>
              <div className="az-step-copy">
                <strong>Nộp bài và xem lời giải</strong>
                <span>Quy đổi thang điểm 10, đối chiếu đáp án từng ý</span>
              </div>
            </li>
          </ol>

          <Link to="/student/exams" className="btn btn-primary btn-block">
            Vào phòng luyện đề
          </Link>
        </div>

        {/* Card 3: Right stack (Dark Cobalt stats banner + History quick card) */}
        <div className="az-bento-side stack-md">
          <div className="az-feature-banner">
            <span className="az-feature-kicker">Thành tích cá nhân</span>
            <h2 className="az-feature-title num">
              {loadingSubs
                ? "Đang tải điểm…"
                : scoredSubs.length > 0
                ? `Điểm TB: ${avgScore} / 10`
                : "Sẵn sàng bài thi đầu tiên"}
            </h2>
            <p className="az-feature-desc num">
              {scoredSubs.length > 0
                ? `Điểm cao nhất: ${bestScore} · ${exams.length} đề đang mở trên hệ thống.`
                : `Hiện có ${exams.length} đề thi chuẩn GDPT 2018 đang mở.`}
            </p>
            <Link to="/student/history" className="az-banner-btn">
              Xem bảng điểm
            </Link>
          </div>

          <Link to="/student/history" className="az-compact-card">
            <span className="az-task-icon is-amber" aria-hidden="true">
              <ClockHistoryIcon size={18} />
            </span>
            <div className="az-task-body">
              <strong className="az-task-title num">
                {loadingSubs ? "…" : `${mySubs.length} bài đã hoàn thành`}
              </strong>
              <span className="az-task-meta">Xem lại đáp án từng phần hoặc tải bảng điểm CSV</span>
            </div>
            <ChevronRightIcon size={18} className="az-chevron" />
          </Link>
        </div>
      </section>

      {/* Bottom Wide Card: Tiếp tục học / Kết quả gần đây */}
      <section className="az-card stack-md" aria-labelledby="student-recent-history">
        <div className="az-card-head">
          <h2 id="student-recent-history">Tiếp tục ôn tập</h2>
          <Link to="/student/history" className="az-link-more">
            <span>Tất cả kết quả</span>
            <ChevronRightIcon size={15} />
          </Link>
        </div>

        {loadingSubs ? (
          <TableSkeleton rows={3} cols={4} />
        ) : recentSubs.length === 0 ? (
          <div className="az-empty-inline">
            <p className="page-sub">Chưa có bài thi nào được nộp.</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Đề thi</th>
                  <th>Khối &amp; Môn</th>
                  <th>Thời gian nộp</th>
                  <th className="cell-center">Điểm</th>
                  <th className="cell-end">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {recentSubs.map((sub) => {
                  const ex = examById[sub.exam_id];
                  return (
                    <tr key={sub.id}>
                      <td>
                        <strong>{ex?.title || "Đề thi đã gỡ"}</strong>
                      </td>
                      <td>
                        {ex ? (
                          <div className="row-wrap">
                            <span className="tag tag-accent">{getGradeLabel(ex.grade_level)}</span>
                            <span className="tag">{ex.subject || "Toán"}</span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="cell-num">
                        {new Date(sub.created_at).toLocaleString("vi-VN")}
                      </td>
                      <td className="cell-center cell-num">
                        <span className="tag tag-success">
                          {sub.score !== null && sub.score !== undefined
                            ? Number(sub.score).toFixed(2)
                            : "—"}
                        </span>
                      </td>
                      <td className="cell-end">
                        {ex ? (() => {
                          const session = getQuickSessionState(ex);
                          return (
                            <button
                              type="button"
                              className="az-pill-btn"
                              disabled={!session.canTake}
                              onClick={() =>
                                session.needsPin
                                  ? navigate("/student/exams")
                                  : navigate(`/student/exams/${ex.id}/take`)
                              }
                            >
                              {session.label}
                            </button>
                          );
                        })() : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
