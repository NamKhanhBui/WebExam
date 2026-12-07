import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { API } from "../../config";
import { useAuth } from "../../context/AuthContext";
import {
  UserIcon,
  FolderIcon,
  DatabaseIcon,
  ShieldIcon
} from "../../components/Icons";
import { EmptyState, TableSkeleton } from "../../components/Feedback";

export function AdminOverview({ exams, examsLoading }) {
  const { token, user } = useAuth();
  const [users, setUsers] = useState([]);
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      axios
        .get(`${API}/auth/users`, { headers: { Authorization: "Bearer " + token } })
        .catch(() => ({ data: [] })),
      axios
        .get(`${API}/submissions/admin/violations`, {
          headers: { Authorization: "Bearer " + token }
        })
        .catch(() => ({ data: [] }))
    ])
      .then(([uRes, vRes]) => {
        if (!active) return;
        setUsers(Array.isArray(uRes.data) ? uRes.data : []);
        setViolations(Array.isArray(vRes.data) ? vRes.data : []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const displayName = user?.full_name || user?.username || "Quản trị viên";
  const studentCount = users.filter((u) => (u.role || "student") === "student").length;
  const teacherCount = users.filter((u) => u.role === "teacher").length;
  const proctoredExams = exams.filter((e) => e.anti_cheat_enabled).length;
  const recentViolations = violations.slice(0, 5);

  const usersById = {};
  users.forEach((u) => {
    usersById[u.id] = u;
  });
  const examsById = {};
  exams.forEach((e) => {
    examsById[e.id] = e;
  });

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Điều hành hệ thống: {displayName}</h1>
          <p className="page-sub">
            Quản trị tập trung tài khoản Giáo viên và Học sinh, kho đề toàn trường, ngân hàng câu hỏi và nhật ký chống gian lận.
          </p>
        </div>

        <div className="page-actions">
          <Link to="/admin/users" className="btn btn-primary">
            <UserIcon size={16} />
            <span>Quản lý tài khoản</span>
          </Link>
          <Link to="/admin/violations" className="btn btn-secondary">
            <ShieldIcon size={16} />
            <span>Nhật ký vi phạm</span>
          </Link>
        </div>
      </div>

      <section aria-label="Chỉ số vận hành toàn trường" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Tổng tài khoản</span>
          <strong className="stat-value">{loading ? "…" : users.length}</strong>
          <span className="stat-note">
            {studentCount} Học sinh, {teacherCount} Giáo viên
          </span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Kho đề toàn trường</span>
          <strong className="stat-value">{examsLoading ? "…" : exams.length}</strong>
          <span className="stat-note">{proctoredExams} đề đang bật giám sát</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Bài thi có vi phạm</span>
          <strong className="stat-value">{loading ? "…" : violations.length}</strong>
          <span className="stat-note">Ghi nhận từ hệ thống giám sát</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Tự động thu bài</span>
          <strong className="stat-value">
            {loading
              ? "…"
              : violations.filter((v) => v.auto_submitted_reason === "violation_limit").length}
          </strong>
          <span className="stat-note">Vượt giới hạn cảnh báo</span>
        </div>
      </section>

      <section className="card-grid" aria-label="Phân khu quản trị nhanh">
        <article className="surface-card exam-item">
          <div className="stack-xs">
            <div className="row-wrap">
              <UserIcon size={18} />
              <strong>Tài khoản Giáo viên & Học sinh</strong>
            </div>
            <p className="page-sub">
              Tạo mới trực tiếp tài khoản Giáo viên hoặc Học sinh, phân quyền và xuất danh sách CSV toàn trường.
            </p>
          </div>
          <Link to="/admin/users" className="btn btn-secondary btn-block">
            Mở quản lý tài khoản
          </Link>
        </article>

        <article className="surface-card exam-item">
          <div className="stack-xs">
            <div className="row-wrap">
              <FolderIcon size={18} />
              <strong>Kho đề & Chống gian lận</strong>
            </div>
            <p className="page-sub">
              Kiểm duyệt đề thi các bộ môn, dán ảnh Ctrl + V cho câu thiếu hình, bật/tắt chống gian lận và xem điểm.
            </p>
          </div>
          <Link to="/admin/exams" className="btn btn-secondary btn-block">
            Mở kho đề nhà trường
          </Link>
        </article>

        <article className="surface-card exam-item">
          <div className="stack-xs">
            <div className="row-wrap">
              <DatabaseIcon size={18} />
              <strong>Ngân hàng câu hỏi chung</strong>
            </div>
            <p className="page-sub">
              Tra cứu, chỉnh sửa và bổ sung câu hỏi chuẩn GDPT 2018 (Phần I, II, III) của tất cả các tổ bộ môn.
            </p>
          </div>
          <Link to="/admin/question-bank" className="btn btn-secondary btn-block">
            Mở ngân hàng câu hỏi
          </Link>
        </article>
      </section>

      <section className="stack-md" aria-labelledby="admin-recent-violations">
        <div className="auth-row">
          <h2 id="admin-recent-violations">Cảnh báo vi phạm gần đây</h2>
          <Link to="/admin/violations" className="text-action">
            Xem toàn bộ nhật ký
          </Link>
        </div>

        {loading ? (
          <TableSkeleton rows={3} cols={5} />
        ) : recentViolations.length === 0 ? (
          <EmptyState
            icon={<ShieldIcon size={24} />}
            title="Chưa phát sinh vi phạm phòng thi"
            description="Mọi lượt làm bài gần đây đều tuân thủ quy chế phòng thi."
          />
        ) : (
          <div className="surface-card table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Học sinh</th>
                  <th>Đề thi</th>
                  <th className="cell-center">Số lần vi phạm</th>
                  <th className="cell-center">Trạng thái</th>
                  <th className="cell-end">Thời điểm</th>
                </tr>
              </thead>
              <tbody>
                {recentViolations.map((row) => {
                  const u = usersById[row.user_id] || {};
                  const ex = examsById[row.exam_id] || {};
                  const isForced = row.auto_submitted_reason === "violation_limit";
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{u.full_name || row.user_id}</strong>
                        {u.class_name ? <div className="page-sub">Lớp {u.class_name}</div> : null}
                      </td>
                      <td>{ex.title || row.exam_id}</td>
                      <td className="cell-center">
                        <span className={`tag num ${isForced ? "tag-danger" : "tag-warning"}`}>
                          {row.violation_count} lần
                        </span>
                      </td>
                      <td className="cell-center">
                        {isForced ? (
                          <span className="tag tag-danger">Tự động thu bài</span>
                        ) : (
                          <span className="tag">Đã nộp</span>
                        )}
                      </td>
                      <td className="cell-end cell-num">
                        {new Date(row.created_at).toLocaleString("vi-VN")}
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
