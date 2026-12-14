import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { listBankSubjects } from "../../services/firebaseApi";
import {
  getGradeLabel,
  getUserAssignedSubjects,
  isTeacherOnlyUser
} from "../../constants/thpt2018";
import {
  PlusCircleIcon,
  FolderIcon,
  DatabaseIcon,
  BookOpenIcon,
  BarChartIcon,
  EditIcon,
  ClockIcon,
  ShieldIcon,
  UploadIcon,
  UserIcon,
  ChevronRightIcon
} from "../../components/Icons";
import { EmptyState, ErrorState, TableSkeleton } from "../../components/Feedback";

function getExamQuestionCount(ex) {
  const direct = Number(ex?.question_count ?? ex?.total_questions);
  if (Number.isFinite(direct) && direct > 0) return direct;
  return (Number(ex?.mc_count) || 0) + (Number(ex?.tf_count) || 0) + (Number(ex?.sa_count) || 0);
}

function formatStructure(ex) {
  const parts = [];
  if (Number(ex.mc_count) > 0) parts.push(`P.I: ${ex.mc_count}`);
  if (Number(ex.tf_count) > 0) parts.push(`P.II: ${ex.tf_count}`);
  if (Number(ex.sa_count) > 0) parts.push(`P.III: ${ex.sa_count}`);
  return parts.length > 0 ? parts.join(", ") : `${getExamQuestionCount(ex)} câu`;
}

export function TeacherOverview({ exams, examsLoading, examsError, onRetryExams }) {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [bankSubjects, setBankSubjects] = useState([]);

  const teacherOnly = isTeacherOnlyUser(user);
  const assignedSubjects = teacherOnly ? getUserAssignedSubjects(user) : null;
  const isUnassignedTeacher = teacherOnly && assignedSubjects.length === 0;
  const subjectsKey = Array.isArray(assignedSubjects) ? assignedSubjects.join("|") : "ALL";

  useEffect(() => {
    let active = true;
    const allowed =
      subjectsKey === "ALL" ? null : subjectsKey ? subjectsKey.split("|") : [];
    listBankSubjects({ allowedSubjects: allowed })
      .then((list) => {
        if (active) setBankSubjects(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (active) setBankSubjects([]);
      });
    return () => {
      active = false;
    };
  }, [token, subjectsKey]);

  const displayName = user?.full_name || user?.username || "Giáo viên";
  const proctoredCount = exams.filter((e) => e.anti_cheat_enabled).length;
  const totalQuestionsInExams = exams.reduce(
    (sum, e) => sum + getExamQuestionCount(e),
    0
  );
  const recentExams = exams.slice(0, 6);

  return (
    <div className="stack-lg">
      {/* Dark Cobalt Welcome Banner (Image 2 style) */}
      <section className="az-welcome-banner" aria-labelledby="teacher-welcome">
        <div className="row-wrap" style={{ marginBottom: "8px" }}>
          {teacherOnly ? (
            assignedSubjects.length > 0 ? (
              <span className="tag tag-accent">
                Giáo viên bộ môn · {assignedSubjects.join(", ")}
              </span>
            ) : (
              <span className="tag tag-warning">Chưa phân công bộ môn</span>
            )
          ) : null}
        </div>
        <h1 id="teacher-welcome" className="az-welcome-title">
          Chào mừng trở lại, {displayName}
        </h1>
        <p className="az-welcome-sub">
          Biên soạn đề thi 3 phần GDPT 2018, quản lý Kho đề bộ môn và theo dõi bảng điểm lớp học.
        </p>
      </section>

      {isUnassignedTeacher ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Tài khoản chưa được phân công bộ môn"
          description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi soạn câu hỏi hoặc phát hành đề thi."
        />
      ) : null}

      {/* Group 1: Quản lý thi & đề */}
      <section className="stack-md" aria-labelledby="teacher-group-manage">
        <h2 id="teacher-group-manage" className="az-group-title">
          Quản lý học tập
        </h2>
        <div className="az-tile-grid">
          <Link to="/teacher/exams/new" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <PlusCircleIcon size={22} />
            </span>
            <strong className="az-tile-title">Ra đề chuẩn 2018</strong>
            <span className="az-tile-sub">Tạo đề mới đủ 3 phần</span>
          </Link>

          <Link to="/teacher/exams" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <FolderIcon size={22} />
            </span>
            <strong className="az-tile-title">Kho đề bộ môn</strong>
            <span className="az-tile-sub num">
              {examsLoading ? "…" : `${exams.length} đề đang phát hành`}
            </span>
          </Link>

          <Link to="/teacher/exams" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <ShieldIcon size={22} />
            </span>
            <strong className="az-tile-title">Giám sát phòng thi</strong>
            <span className="az-tile-sub num">
              {examsLoading ? "…" : `${proctoredCount} đề đang bật giám sát`}
            </span>
          </Link>

          <Link to="/teacher/exams" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <BarChartIcon size={22} />
            </span>
            <strong className="az-tile-title">Bảng điểm &amp; thống kê</strong>
            <span className="az-tile-sub num">
              {examsLoading ? "…" : `${totalQuestionsInExams} câu hỏi trên đề`}
            </span>
          </Link>
        </div>
      </section>

      {/* Group 2: Nội dung & Công cụ */}
      <section className="stack-md" aria-labelledby="teacher-group-tools">
        <h2 id="teacher-group-tools" className="az-group-title">
          Nội dung &amp; Công cụ
        </h2>
        <div className="az-tile-grid">
          <Link to="/teacher/question-bank" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <DatabaseIcon size={22} />
            </span>
            <strong className="az-tile-title">Ngân hàng câu hỏi</strong>
            <span className="az-tile-sub num">{bankSubjects.length} môn đã có dữ liệu</span>
          </Link>

          <Link to="/teacher/exams/new" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <UploadIcon size={22} />
            </span>
            <strong className="az-tile-title">Nhập tệp Word / PDF</strong>
            <span className="az-tile-sub">Bóc tách công thức LaTeX &amp; ngữ liệu</span>
          </Link>

          <Link to="/teacher/profile" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <UserIcon size={22} />
            </span>
            <strong className="az-tile-title">Hồ sơ giáo viên</strong>
            <span className="az-tile-sub">Cập nhật tổ chuyên môn &amp; mật khẩu</span>
          </Link>
        </div>
      </section>

      {/* Group 3: Truy cập nhanh — Đề thi quản lý gần đây */}
      <section className="az-card stack-md" aria-labelledby="teacher-recent-heading">
        <div className="az-card-head">
          <h2 id="teacher-recent-heading">Đề thi quản lý gần đây</h2>
          <Link to="/teacher/exams" className="az-link-more">
            <span>Mở toàn bộ kho đề</span>
            <ChevronRightIcon size={15} />
          </Link>
        </div>

        {isUnassignedTeacher ? (
          <EmptyState
            icon={<ShieldIcon size={24} />}
            title="Tài khoản chưa được phân công bộ môn"
            description="Liên hệ Quản trị viên nhà trường để được gán bộ môn phụ trách trước khi soạn câu hỏi hoặc phát hành đề thi."
          />
        ) : examsLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : examsError ? (
          <ErrorState message={examsError} onRetry={onRetryExams} />
        ) : recentExams.length === 0 ? (
          <EmptyState
            icon={<BookOpenIcon size={24} />}
            title="Chưa có đề thi nào trong kho"
            description="Nạp ngân hàng câu hỏi và tạo đề kiểm tra đầu tiên cho bộ môn phụ trách."
            action={
              <Link to="/teacher/exams/new" className="btn btn-primary">
                Tạo đề đầu tiên
              </Link>
            }
          />
        ) : (
          <div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên đề thi</th>
                  <th>Khối &amp; Môn</th>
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
