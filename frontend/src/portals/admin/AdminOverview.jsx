import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import {
  listAllUsers,
  listAllViolations,
  getExamSecurityStatus,
  migrateLegacyExamSecurity
} from "../../services/firebaseApi";
import {
  UserIcon,
  FolderIcon,
  DatabaseIcon,
  BarChartIcon,
  ShieldIcon,
  BookOpenIcon,
  ChevronRightIcon,
  CheckCircleIcon,
  AlertTriangleIcon,
  RefreshCwIcon,
  SettingsIcon
} from "../../components/Icons";
import { EmptyState, TableSkeleton, useFeedback } from "../../components/Feedback";

export function AdminOverview({ exams, examsLoading }) {
  const { token, user } = useAuth();
  const { toast, confirm } = useFeedback();
  const [users, setUsers] = useState([]);
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [secStatus, setSecStatus] = useState({
    loading: true,
    serverGradingReady: false,
    aiParserReady: false,
    unreachable: false
  });
  const [migrating, setMigrating] = useState(false);
  const [migrationSummary, setMigrationSummary] = useState(null);

  const loadSecurityStatus = useCallback(async () => {
    setSecStatus((prev) => ({ ...prev, loading: true }));
    const res = await getExamSecurityStatus();
    setSecStatus({
      loading: false,
      serverGradingReady: Boolean(res.serverGradingReady),
      aiParserReady: Boolean(res.aiParserReady),
      unreachable: Boolean(res.unreachable)
    });
  }, []);

  useEffect(() => {
    loadSecurityStatus();
  }, [loadSecurityStatus]);

  async function handleMigrateLegacy() {
    if (migrating) return;
    const accepted = await confirm({
      title: "Đồng bộ dữ liệu sang chuẩn bảo mật mới?",
      description:
        "Hệ thống sẽ tách đáp án của các đề thi cũ sang vùng bảo mật riêng và cập nhật bảng tra cứu tên đăng nhập. Nội dung câu hỏi và kết quả đã thi được giữ nguyên.",
      confirmLabel: "Đồng bộ ngay",
      cancelLabel: "Hủy"
    });
    if (!accepted) return;

    setMigrating(true);
    setMigrationSummary(null);
    try {
      const result = await migrateLegacyExamSecurity();
      setMigrationSummary(result);
      if (result.migratedExams === 0 && result.migratedUsers === 0) {
        toast.info("Toàn bộ dữ liệu đề thi và tài khoản đã đạt chuẩn bảo mật mới.");
      } else {
        toast.success(
          `Đã đồng bộ ${result.migratedExams} đề thi (${result.migratedQuestions} câu hỏi) và ${result.migratedUsers} tài khoản.`
        );
      }
    } catch (err) {
      toast.error(
        err?.message || "Không thể đồng bộ dữ liệu cũ lúc này. Kiểm tra kết nối và thử lại."
      );
    } finally {
      setMigrating(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      listAllUsers().catch(() => []),
      listAllViolations().catch(() => [])
    ])
      .then(([uRes, vRes]) => {
        if (!active) return;
        setUsers(Array.isArray(uRes) ? uRes : []);
        setViolations(Array.isArray(vRes) ? vRes : []);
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
  const autoSubmittedCount = violations.filter(
    (v) => v.auto_submitted_reason === "violation_limit"
  ).length;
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
      {/* Dark Cobalt Welcome Banner (Image 2 style) */}
      <section className="az-welcome-banner" aria-labelledby="admin-welcome">
        <h1 id="admin-welcome" className="az-welcome-title">
          Chào mừng trở lại, {displayName}
        </h1>
        <p className="az-welcome-sub">
          Quản trị tài khoản Giáo viên và Học sinh, kho đề toàn trường và nhật ký giám sát phòng thi.
        </p>
      </section>

      {/* Group 1: Quản lý hệ thống */}
      <section className="stack-md" aria-labelledby="admin-group-system">
        <h2 id="admin-group-system" className="az-group-title">
          Quản lý hệ thống
        </h2>
        <div className="az-tile-grid">
          <Link to="/admin/users" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <UserIcon size={22} />
            </span>
            <strong className="az-tile-title">Tài khoản nhà trường</strong>
            <span className="az-tile-sub num">
              {loading ? "…" : `${studentCount} Học sinh · ${teacherCount} Giáo viên`}
            </span>
          </Link>

          <Link to="/admin/exams" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <FolderIcon size={22} />
            </span>
            <strong className="az-tile-title">Kho đề toàn trường</strong>
            <span className="az-tile-sub num">
              {examsLoading ? "…" : `${exams.length} đề · ${proctoredExams} bật giám sát`}
            </span>
          </Link>

          <Link to="/admin/question-bank" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <DatabaseIcon size={22} />
            </span>
            <strong className="az-tile-title">Ngân hàng câu hỏi</strong>
            <span className="az-tile-sub">Xem và tra cứu câu hỏi 3 phần (chỉ xem)</span>
          </Link>

          <Link to="/admin/analytics" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <BarChartIcon size={22} />
            </span>
            <strong className="az-tile-title">Phân tích phổ điểm</strong>
            <span className="az-tile-sub">Phổ điểm trực tiếp toàn trường theo lớp và đề</span>
          </Link>

          <Link to="/admin/violations" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <ShieldIcon size={22} />
            </span>
            <strong className="az-tile-title">Nhật ký vi phạm</strong>
            <span className="az-tile-sub num">
              {loading ? "…" : `${violations.length} lượt · ${autoSubmittedCount} tự thu bài`}
            </span>
          </Link>
        </div>
      </section>

      {/* Group 2: Trạng thái bảo mật phòng thi & đồng bộ dữ liệu */}
      <section className="az-card stack-md" aria-labelledby="admin-security-status">
        <div className="az-card-head">
          <div className="stack-xs">
            <h2 id="admin-security-status">Trạng thái bảo mật phòng thi</h2>
            <p className="page-sub">
              Kiểm tra kết nối chấm bài máy chủ, quyền đọc đề AI và đồng bộ dữ liệu cũ sang chuẩn bảo mật mới.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadSecurityStatus}
            disabled={secStatus.loading}
          >
            <RefreshCwIcon size={15} />
            <span>{secStatus.loading ? "Đang kiểm tra…" : "Kiểm tra lại"}</span>
          </button>
        </div>

        <div className="split-equal">
          <div className="surface-card stack-xs">
            <div className="az-card-head">
              <strong>Chấm bài phía máy chủ</strong>
              {secStatus.loading ? (
                <span className="tag">Đang kiểm tra…</span>
              ) : secStatus.serverGradingReady ? (
                <span className="tag tag-success">
                  <CheckCircleIcon size={14} />
                  <span>Đang bật</span>
                </span>
              ) : (
                <span className="tag tag-warning">
                  <AlertTriangleIcon size={14} />
                  <span>Chưa cấu hình khóa máy chủ</span>
                </span>
              )}
            </div>
            <p className="page-sub">
              {secStatus.serverGradingReady
                ? "Đáp án đề thi được khóa ở vùng bảo mật riêng và chấm điểm trực tiếp trên máy chủ."
                : "Chưa bật chấm bài phía máy chủ. Thêm biến FIREBASE_SERVICE_ACCOUNT_JSON trên Vercel rồi triển khai lại để khóa đáp án đề thi."}
            </p>
          </div>

          <div className="surface-card stack-xs">
            <div className="az-card-head">
              <strong>Trình đọc đề AI</strong>
              {secStatus.loading ? (
                <span className="tag">Đang kiểm tra…</span>
              ) : secStatus.aiParserReady ? (
                <span className="tag tag-success">
                  <CheckCircleIcon size={14} />
                  <span>Sẵn sàng</span>
                </span>
              ) : (
                <span className="tag tag-warning">
                  <AlertTriangleIcon size={14} />
                  <span>Chưa gắn khóa AI</span>
                </span>
              )}
            </div>
            <p className="page-sub">
              {secStatus.aiParserReady
                ? "Đã bật xác thực vai trò Giáo viên và Quản trị viên cho trình đọc đề AI."
                : "Thêm biến GEMINI_API_KEY trên Vercel rồi triển khai lại để bật trình đọc đề AI."}
            </p>
          </div>
        </div>

        <div className="az-card-head" style={{ flexWrap: "wrap", gap: "12px" }}>
          <div className="stack-xs">
            <strong>Đồng bộ dữ liệu cũ</strong>
            <p className="page-sub">
              Tách đáp án còn nằm trong đề thi cũ sang vùng bảo mật riêng và bổ sung bảng tra cứu tên đăng nhập.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleMigrateLegacy}
            disabled={migrating}
            aria-busy={migrating ? "true" : undefined}
          >
            <ShieldIcon size={16} />
            <span>
              {migrating ? "Đang đồng bộ…" : "Đồng bộ dữ liệu cũ sang chuẩn bảo mật mới"}
            </span>
          </button>
        </div>

        {migrationSummary ? (
          <div className="surface-card" role="status" aria-live="polite">
            <p className="page-sub num">
              Kết quả đồng bộ: đã cập nhật {migrationSummary.migratedExams}/{migrationSummary.totalExams} đề thi ({migrationSummary.migratedQuestions} câu hỏi) và {migrationSummary.migratedUsers}/{migrationSummary.totalUsers} tài khoản.
            </p>
          </div>
        ) : null}
      </section>

      {/* Group 3: Cài đặt */}
      <section className="stack-md" aria-labelledby="admin-group-settings">
        <h2 id="admin-group-settings" className="az-group-title">
          Tiện ích quản trị
        </h2>
        <div className="az-tile-grid">
          <Link to="/admin/settings" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <SettingsIcon size={22} />
            </span>
            <strong className="az-tile-title">Cấu hình nhà trường</strong>
            <span className="az-tile-sub">Tên đơn vị, logo, màu chủ đạo và danh mục lớp</span>
          </Link>

          <Link to="/admin/profile" className="az-tile">
            <span className="az-tile-icon" aria-hidden="true">
              <BookOpenIcon size={22} />
            </span>
            <strong className="az-tile-title">Hồ sơ quản trị</strong>
            <span className="az-tile-sub">Thông tin tài khoản và bảo mật</span>
          </Link>
        </div>
      </section>

      {/* Group 3: Cảnh báo vi phạm gần đây */}
      <section className="az-card stack-md" aria-labelledby="admin-recent-violations">
        <div className="az-card-head">
          <h2 id="admin-recent-violations">Cảnh báo vi phạm gần đây</h2>
          <Link to="/admin/violations" className="az-link-more">
            <span>Xem toàn bộ nhật ký</span>
            <ChevronRightIcon size={15} />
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
          <div className="table-wrapper">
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
