import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { API } from "../../config";
import { useAuth } from "../../context/AuthContext";
import { getGradeLabel } from "../../constants/thpt2018";
import {
  FileEditIcon,
  ClockHistoryIcon,
  BookOpenIcon,
  ClockIcon
} from "../../components/Icons";
import { EmptyState, ErrorState, TableSkeleton } from "../../components/Feedback";

function formatStructure(ex) {
  const parts = [];
  if (Number(ex.mc_count) > 0) parts.push(`${ex.mc_count} câu P.I`);
  if (Number(ex.tf_count) > 0) parts.push(`${ex.tf_count} câu P.II`);
  if (Number(ex.sa_count) > 0) parts.push(`${ex.sa_count} câu P.III`);
  return parts.length > 0 ? parts.join(", ") : `${ex.total_questions || 0} câu`;
}

export function StudentOverview({ exams, examsLoading, examsError, onRetryExams }) {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [mySubs, setMySubs] = useState([]);
  const [loadingSubs, setLoadingSubs] = useState(true);

  useEffect(() => {
    let active = true;
    setLoadingSubs(true);
    axios
      .get(`${API}/submissions/my`, {
        headers: { Authorization: "Bearer " + token }
      })
      .then((r) => {
        if (active) setMySubs(Array.isArray(r.data) ? r.data : []);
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
  }, [token]);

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
  const attemptedSet = new Set(mySubs.map((s) => s.exam_id));
  const recentExams = exams.slice(0, 6);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Xin chào, {displayName}</h1>
          <p className="page-sub">
            Không gian ôn luyện và kiểm tra định kỳ dành riêng cho học sinh THPT theo cấu trúc đề mới Chương trình GDPT 2018.
          </p>
        </div>

        <div className="page-actions">
          <Link to="/student/exams" className="btn btn-primary">
            <FileEditIcon size={16} />
            <span>Vào phòng luyện đề</span>
          </Link>
          <Link to="/student/history" className="btn btn-secondary">
            <ClockHistoryIcon size={16} />
            <span>Bảng điểm cá nhân</span>
          </Link>
        </div>
      </div>

      <section aria-label="Tiến độ học tập cá nhân" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Đề thi đang mở</span>
          <strong className="stat-value">{examsLoading ? "…" : exams.length}</strong>
          <span className="stat-note">Sẵn sàng làm bài</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Lượt thi hoàn thành</span>
          <strong className="stat-value">{loadingSubs ? "…" : mySubs.length}</strong>
          <span className="stat-note">Đã chấm điểm thang 10</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Điểm trung bình</span>
          <strong className="stat-value">{loadingSubs ? "…" : avgScore}</strong>
          <span className="stat-note">Trên các bài đã nộp</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Điểm cao nhất</span>
          <strong className="stat-value">{loadingSubs ? "…" : bestScore}</strong>
          <span className="stat-note">Thành tích cá nhân</span>
        </div>
      </section>

      <section className="stack-md" aria-labelledby="student-recent-heading">
        <div className="auth-row">
          <h2 id="student-recent-heading">Đề thi mới phát hành</h2>
          <Link to="/student/exams" className="text-action">
            Xem tất cả đề thi
          </Link>
        </div>

        {examsLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : examsError ? (
          <ErrorState message={examsError} onRetry={onRetryExams} />
        ) : recentExams.length === 0 ? (
          <EmptyState
            icon={<BookOpenIcon size={24} />}
            title="Chưa có đề thi nào được mở"
            description="Giáo viên bộ môn hiện chưa phát hành đề kiểm tra mới."
          />
        ) : (
          <div className="surface-card table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên đề kiểm tra / luyện thi</th>
                  <th>Khối & Môn</th>
                  <th>Cấu trúc câu hỏi</th>
                  <th>Thời gian</th>
                  <th className="cell-end">Vào thi</th>
                </tr>
              </thead>
              <tbody>
                {recentExams.map((ex) => {
                  const done = attemptedSet.has(ex.id);
                  return (
                    <tr key={ex.id}>
                      <td>
                        <strong>{ex.title}</strong>
                      </td>
                      <td>
                        <div className="row-wrap">
                          <span className="tag tag-accent">{getGradeLabel(ex.grade_level)}</span>
                          <span className="tag">{ex.subject || "Toán"}</span>
                          {ex.anti_cheat_enabled ? (
                            <span className="tag tag-warning">Giám sát thi</span>
                          ) : null}
                          {done ? <span className="tag tag-success">Đã làm</span> : null}
                        </div>
                      </td>
                      <td className="cell-num">{formatStructure(ex)}</td>
                      <td className="cell-num">
                        <span className="row-wrap">
                          <ClockIcon size={14} />
                          <span>{ex.duration} phút</span>
                        </span>
                      </td>
                      <td className="cell-end">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => navigate(`/student/exams/${ex.id}/take`)}
                        >
                          {done ? "Làm lại" : "Làm bài"}
                        </button>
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
