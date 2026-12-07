import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { API } from "../../config";
import { useAuth } from "../../context/AuthContext";
import { getGradeLabel } from "../../constants/thpt2018";
import {
  PlusCircleIcon,
  DatabaseIcon,
  BookOpenIcon,
  BarChartIcon,
  EditIcon,
  ClockIcon
} from "../../components/Icons";
import { EmptyState, ErrorState, TableSkeleton } from "../../components/Feedback";

function formatStructure(ex) {
  const parts = [];
  if (Number(ex.mc_count) > 0) parts.push(`P.I: ${ex.mc_count}`);
  if (Number(ex.tf_count) > 0) parts.push(`P.II: ${ex.tf_count}`);
  if (Number(ex.sa_count) > 0) parts.push(`P.III: ${ex.sa_count}`);
  return parts.length > 0 ? parts.join(", ") : `${ex.total_questions || 0} câu`;
}

export function TeacherOverview({ exams, examsLoading, examsError, onRetryExams }) {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [bankSubjects, setBankSubjects] = useState([]);

  useEffect(() => {
    let active = true;
    axios
      .get(`${API}/exams/banks/list/subjects`, {
        headers: { Authorization: "Bearer " + token }
      })
      .then((r) => {
        if (active) setBankSubjects(Array.isArray(r.data) ? r.data : []);
      })
      .catch(() => {
        if (active) setBankSubjects([]);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const displayName = user?.full_name || user?.username || "Giáo viên";
  const proctoredCount = exams.filter((e) => e.anti_cheat_enabled).length;
  const totalQuestionsInExams = exams.reduce(
    (sum, e) => sum + (Number(e.total_questions) || 0),
    0
  );
  const recentExams = exams.slice(0, 6);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Cổng Giáo viên: {displayName}</h1>
          <p className="page-sub">
            Biên soạn ngân hàng câu hỏi 3 phần GDPT 2018, phát hành đề thi đồng bộ ngay sang Cổng Học sinh và theo dõi bảng điểm lớp.
          </p>
        </div>

        <div className="page-actions">
          <Link to="/teacher/exams/new" className="btn btn-primary">
            <PlusCircleIcon size={16} />
            <span>Ra đề chuẩn 2018</span>
          </Link>
          <Link to="/teacher/question-bank" className="btn btn-secondary">
            <DatabaseIcon size={16} />
            <span>Ngân hàng câu hỏi</span>
          </Link>
        </div>
      </div>

      <section aria-label="Thống kê chuyên môn giáo viên" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Đề đang phát hành</span>
          <strong className="stat-value">{examsLoading ? "…" : exams.length}</strong>
          <span className="stat-note">Hiển thị bên Cổng Học sinh</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Môn trong ngân hàng</span>
          <strong className="stat-value">{bankSubjects.length}</strong>
          <span className="stat-note">Sẵn sàng bốc ma trận</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Đề bật giám sát</span>
          <strong className="stat-value">{examsLoading ? "…" : proctoredCount}</strong>
          <span className="stat-note">Chống gian lận phòng thi</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Tổng câu hỏi trên đề</span>
          <strong className="stat-value">{examsLoading ? "…" : totalQuestionsInExams}</strong>
          <span className="stat-note">Cấu trúc Phần I, II, III</span>
        </div>
      </section>

      <section className="stack-md" aria-labelledby="teacher-recent-heading">
        <div className="auth-row">
          <h2 id="teacher-recent-heading">Đề thi quản lý gần đây</h2>
          <Link to="/teacher/exams" className="text-action">
            Mở toàn bộ kho đề
          </Link>
        </div>

        {examsLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : examsError ? (
          <ErrorState message={examsError} onRetry={onRetryExams} />
        ) : recentExams.length === 0 ? (
          <EmptyState
            icon={<BookOpenIcon size={24} />}
            title="Chưa có đề thi nào trong kho"
            description="Hãy nạp ngân hàng câu hỏi và tạo đề kiểm tra đầu tiên."
            action={
              <Link to="/teacher/exams/new" className="btn btn-primary">
                Tạo đề đầu tiên
              </Link>
            }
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
                  <th className="cell-end">Quản lý nhanh</th>
                </tr>
              </thead>
              <tbody>
                {recentExams.map((ex) => (
                  <tr key={ex.id}>
                    <td>
                      <strong>{ex.title}</strong>
                    </td>
                    <td>
                      <div className="row-wrap">
                        <span className="tag tag-accent">{getGradeLabel(ex.grade_level)}</span>
                        <span className="tag">{ex.subject || "Toán"}</span>
                        {ex.anti_cheat_enabled ? (
                          <span className="tag tag-warning num">
                            Giám sát ({ex.max_violations || 3} lần)
                          </span>
                        ) : null}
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
                      <div className="cell-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => navigate(`/teacher/exams/${ex.id}/stats`)}
                        >
                          <BarChartIcon size={14} />
                          <span>Bảng điểm</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => navigate(`/teacher/exams/${ex.id}/edit`)}
                        >
                          <EditIcon size={14} />
                          <span>Sửa đề</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
