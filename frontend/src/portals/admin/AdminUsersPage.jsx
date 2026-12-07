import React, { useState, useEffect } from "react";
import axios from "axios";
import { API } from "../../config";
import { useAuth } from "../../context/AuthContext";
import {
  RefreshCwIcon,
  DownloadIcon,
  SearchIcon,
  TrashIcon,
  ShieldIcon,
  PlusCircleIcon,
  XIcon
} from "../../components/Icons";
import {
  useFeedback,
  EmptyState,
  ErrorState,
  TableSkeleton
} from "../../components/Feedback";

const ROLE_META = {
  admin: { label: "Ban giám hiệu / Admin", tagClass: "tag-danger" },
  teacher: { label: "Giáo viên bộ môn", tagClass: "tag-accent" },
  student: { label: "Học sinh THPT", tagClass: "tag-success" }
};

export function AdminUsersPage() {
  const { token } = useAuth();
  const [allUsers, setAllUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [newUser, setNewUser] = useState({
    role: "teacher",
    full_name: "",
    class_name: "",
    username: "",
    email: "",
    password: ""
  });

  const { toast, confirm } = useFeedback();

  const loadUsers = () => {
    setLoading(true);
    setError("");
    axios
      .get(`${API}/auth/users`, { headers: { Authorization: "Bearer " + token } })
      .then((r) => setAllUsers(Array.isArray(r.data) ? r.data : []))
      .catch(() => setError("Không thể tải danh sách tài khoản toàn trường."))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadUsers();
  }, [token]);

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    setCreateError("");
    if (!newUser.full_name.trim() || !newUser.username.trim() || !newUser.password) {
      setCreateError("Vui lòng nhập đầy đủ họ tên, tên đăng nhập và mật khẩu.");
      return;
    }
    if (newUser.password.length < 6) {
      setCreateError("Mật khẩu cần tối thiểu 6 ký tự.");
      return;
    }

    setCreating(true);
    try {
      await axios.post(
        `${API}/auth/users`,
        {
          role: newUser.role,
          full_name: newUser.full_name.trim(),
          class_name: newUser.class_name.trim() || null,
          username: newUser.username.trim(),
          email: newUser.email.trim() || null,
          password: newUser.password
        },
        { headers: { Authorization: "Bearer " + token } }
      );
      toast.success(
        `Đã tạo tài khoản ${
          newUser.role === "teacher" ? "Giáo viên" : "Học sinh"
        } (${newUser.username.trim()}).`
      );
      setCreateOpen(false);
      setNewUser({
        role: "teacher",
        full_name: "",
        class_name: "",
        username: "",
        email: "",
        password: ""
      });
      loadUsers();
    } catch (err) {
      setCreateError(
        err?.response?.data?.error || "Không thể tạo tài khoản. Tên đăng nhập hoặc email đã tồn tại."
      );
    } finally {
      setCreating(false);
    }
  };

  const changeRole = async (userObj, newRole) => {
    const roleLabel = ROLE_META[newRole]?.label || newRole;
    const ok = await confirm({
      title: "Phân quyền tài khoản nhà trường",
      description: `Chuyển tài khoản "${userObj.username}" sang vai trò "${roleLabel}"?`,
      confirmLabel: "Xác nhận đổi quyền",
      cancelLabel: "Hủy"
    });
    if (!ok) return;

    try {
      await axios.put(
        `${API}/auth/users/${userObj.id}/role`,
        { role: newRole },
        { headers: { Authorization: "Bearer " + token } }
      );
      toast.success(`Đã cập nhật quyền cho ${userObj.username}.`);
      loadUsers();
    } catch {
      toast.error("Không thể thay đổi quyền cho tài khoản này.");
    }
  };

  const delUser = async (userObj) => {
    const ok = await confirm({
      title: "Xóa tài khoản khỏi hệ thống?",
      description: `Tài khoản "${userObj.username}" (${userObj.full_name || "Chưa rõ tên"}) sẽ bị xóa vĩnh viễn.`,
      confirmLabel: "Xóa tài khoản",
      cancelLabel: "Hủy",
      variant: "danger"
    });
    if (!ok) return;

    try {
      await axios.delete(`${API}/auth/users/${userObj.id}`, {
        headers: { Authorization: "Bearer " + token }
      });
      toast.success(`Đã xóa tài khoản ${userObj.username}.`);
      loadUsers();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Không thể xóa tài khoản này.");
    }
  };

  const exportUsersReport = () => {
    if (allUsers.length === 0) {
      toast.warning("Chưa có dữ liệu tài khoản để xuất danh sách.");
      return;
    }
    const rows = [["id", "ho_va_ten", "lop_don_vi", "tai_khoan", "email", "vai_tro"]];
    allUsers.forEach((u) => {
      rows.push([
        u.id || "",
        u.full_name || "",
        u.class_name || "",
        u.username || "",
        u.email || "",
        u.role || "student"
      ]);
    });
    const csv = rows
      .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "danh_sach_giao_vien_hoc_sinh_thpt.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const countByRole = (r) =>
    allUsers.filter((u) => (u.role || "student").toLowerCase() === r).length;

  const filteredUsers = allUsers.filter((u) => {
    const normalizedRole = (u.role || "student").toLowerCase();
    if (roleFilter !== "all" && normalizedRole !== roleFilter) return false;
    const kw = search.trim().toLowerCase();
    if (!kw) return true;
    return (
      (u.full_name && u.full_name.toLowerCase().includes(kw)) ||
      (u.class_name && u.class_name.toLowerCase().includes(kw)) ||
      (u.username && u.username.toLowerCase().includes(kw)) ||
      (u.email && u.email.toLowerCase().includes(kw))
    );
  });

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Quản lý tài khoản toàn trường</h1>
          <p className="page-sub">
            Cấp tài khoản mới cho Giáo viên và Học sinh, phân quyền truy cập các cổng (/student, /teacher) và xuất báo cáo.
          </p>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadUsers}
          >
            <RefreshCwIcon size={16} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={exportUsersReport}
            disabled={allUsers.length === 0}
          >
            <DownloadIcon size={16} />
            <span>Xuất CSV</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setCreateError("");
              setCreateOpen(true);
            }}
          >
            <PlusCircleIcon size={16} />
            <span>Tạo tài khoản mới</span>
          </button>
        </div>
      </div>

      <section aria-label="Thống kê tài khoản trường THPT" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Tổng tài khoản</span>
          <strong className="stat-value">{loading ? "…" : allUsers.length}</strong>
          <span className="stat-note">Toàn trường</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Học sinh THPT</span>
          <strong className="stat-value">{loading ? "…" : countByRole("student")}</strong>
          <span className="stat-note">Cổng /student</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Giáo viên bộ môn</span>
          <strong className="stat-value">{loading ? "…" : countByRole("teacher")}</strong>
          <span className="stat-note">Cổng /teacher</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Quản trị viên</span>
          <strong className="stat-value">{loading ? "…" : countByRole("admin")}</strong>
          <span className="stat-note">Cổng /admin</span>
        </div>
      </section>

      <div className="filter-bar">
        <div className="field-control filter-bar-search">
          <span className="field-leading-icon">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            aria-label="Tìm theo họ tên, lớp, tài khoản hoặc email"
            className="field-input has-leading-icon has-trailing-btn"
            placeholder="Tìm theo họ tên, lớp (VD: 12A1), mã tài khoản…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              className="btn-icon field-trailing-btn"
              onClick={() => setSearch("")}
              aria-label="Xóa từ khóa"
            >
              <XIcon size={16} />
            </button>
          ) : null}
        </div>

        <div className="segmented" role="group" aria-label="Lọc theo nhóm đối tượng">
          {[
            { id: "all", label: "Tất cả" },
            { id: "student", label: "Học sinh" },
            { id: "teacher", label: "Giáo viên" },
            { id: "admin", label: "Quản trị" }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`seg-btn ${roleFilter === tab.id ? "is-active" : ""}`}
              aria-pressed={roleFilter === tab.id}
              onClick={() => setRoleFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadUsers} />
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Không tìm thấy tài khoản phù hợp"
          description="Thử thay đổi bộ lọc nhóm đối tượng hoặc nhấn Tạo tài khoản mới."
        />
      ) : (
        <div className="surface-card table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Họ và tên</th>
                <th>Lớp / Tổ</th>
                <th>Tài khoản</th>
                <th>Email</th>
                <th>Nhóm quyền</th>
                <th className="cell-end">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const roleKey = (u.role || "student").toLowerCase();
                const meta = ROLE_META[roleKey] || ROLE_META.student;
                return (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.full_name || "Chưa cập nhật"}</strong>
                    </td>
                    <td>{u.class_name || "—"}</td>
                    <td>
                      <code className="code-chip">{u.username}</code>
                    </td>
                    <td>{u.email || "—"}</td>
                    <td>
                      <span className={`tag ${meta.tagClass}`}>{meta.label}</span>
                    </td>
                    <td className="cell-end">
                      <div className="cell-actions">
                        <select
                          aria-label={`Đổi vai trò cho ${u.username}`}
                          className="field-select"
                          style={{ width: "auto" }}
                          value={roleKey === "admin" ? "admin" : roleKey}
                          onChange={(e) => changeRole(u, e.target.value)}
                          disabled={roleKey === "admin"}
                        >
                          {roleKey === "admin" ? (
                            <option value="admin">Ban giám hiệu / Admin</option>
                          ) : null}
                          <option value="student">Cấp quyền: Học sinh</option>
                          <option value="teacher">Cấp quyền: Giáo viên</option>
                        </select>

                        {roleKey !== "admin" ? (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => delUser(u)}
                          >
                            <TrashIcon size={14} />
                            <span>Xóa</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {createOpen ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-account-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateOpen(false);
          }}
        >
          <div className="modal-panel modal-panel-sm">
            <div className="modal-head">
              <h2 id="create-account-title">Cấp tài khoản mới</h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setCreateOpen(false)}
                aria-label="Đóng hộp thoại"
              >
                <XIcon size={18} />
              </button>
            </div>
            <form className="modal-scroll" onSubmit={handleCreateAccount} noValidate>
              <div className="segmented" role="group" aria-label="Chọn vai trò tài khoản mới">
                <button
                  type="button"
                  className={`seg-btn ${newUser.role === "teacher" ? "is-active" : ""}`}
                  onClick={() => setNewUser({ ...newUser, role: "teacher" })}
                >
                  Giáo viên (/teacher)
                </button>
                <button
                  type="button"
                  className={`seg-btn ${newUser.role === "student" ? "is-active" : ""}`}
                  onClick={() => setNewUser({ ...newUser, role: "student" })}
                >
                  Học sinh (/student)
                </button>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-fullname">
                  Họ và tên
                </label>
                <input
                  id="new-acc-fullname"
                  type="text"
                  className="field-input"
                  placeholder={
                    newUser.role === "teacher" ? "Ví dụ: Nguyễn Minh Anh" : "Ví dụ: Trần Minh Khôi"
                  }
                  value={newUser.full_name}
                  onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                  required
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-class">
                  {newUser.role === "teacher" ? "Tổ bộ môn" : "Lớp"}
                </label>
                <input
                  id="new-acc-class"
                  type="text"
                  className="field-input"
                  placeholder={newUser.role === "teacher" ? "Ví dụ: Tổ Toán" : "Ví dụ: 12A1"}
                  value={newUser.class_name}
                  onChange={(e) => setNewUser({ ...newUser, class_name: e.target.value })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-username">
                  Tên đăng nhập
                </label>
                <input
                  id="new-acc-username"
                  type="text"
                  className="field-input"
                  placeholder="Tên đăng nhập viết liền"
                  value={newUser.username}
                  onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                  required
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-email">
                  Email (tùy chọn)
                </label>
                <input
                  id="new-acc-email"
                  type="email"
                  className="field-input"
                  placeholder="email@thpt.edu.vn"
                  value={newUser.email}
                  onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-password">
                  Mật khẩu khởi tạo
                </label>
                <input
                  id="new-acc-password"
                  type="password"
                  className="field-input"
                  placeholder="Tối thiểu 6 ký tự"
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                  required
                />
              </div>

              {createError ? (
                <div className="field-error" role="alert">
                  {createError}
                </div>
              ) : null}

              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateOpen(false)}
                >
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? "Đang tạo…" : "Tạo tài khoản"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
