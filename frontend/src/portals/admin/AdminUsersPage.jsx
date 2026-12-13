import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from "../../context/AuthContext";
import { useBrand } from "../../context/BrandContext";
import {
  listAllUsers,
  adminCreateUser,
  adminUpdateUserRole,
  adminUpdateTeacherSubjects,
  adminDeleteUser
} from "../../services/firebaseApi";
import { getPrimaryRole } from "../../../api/_bulkAndScoreboardLogic.js";
import { THPT_SUBJECTS } from "../../constants/thpt2018";
import { BulkUserImportModal } from "./BulkUserImportModal";
import {
  RefreshCwIcon,
  DownloadIcon,
  UploadIcon,
  SearchIcon,
  TrashIcon,
  ShieldIcon,
  PlusCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon
} from "../../components/Icons";
import {
  useFeedback,
  EmptyState,
  ErrorState,
  TableSkeleton
} from "../../components/Feedback";

const ROLE_META = {
  admin: { label: "Ban giám hiệu / Quản trị", tagClass: "tag-danger" },
  teacher: { label: "Giáo viên bộ môn", tagClass: "tag-accent" },
  student: { label: "Học sinh THPT", tagClass: "tag-success" }
};

const PAGE_SIZE = 50;

export function AdminUsersPage() {
  const { token } = useAuth();
  const { refreshBrand } = useBrand();
  const [allUsers, setAllUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [classFilter, setClassFilter] = useState("all");
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [newUser, setNewUser] = useState({
    role: "teacher",
    full_name: "",
    class_name: "",
    username: "",
    email: "",
    password: "",
    assigned_subjects: []
  });

  const [subjectModalUser, setSubjectModalUser] = useState(null);
  const [subjectDraft, setSubjectDraft] = useState([]);
  const [subjectError, setSubjectError] = useState("");
  const [savingSubjects, setSavingSubjects] = useState(false);

  const { toast, confirm } = useFeedback();

  const loadUsers = () => {
    setLoading(true);
    setError("");
    listAllUsers()
      .then((list) => setAllUsers(Array.isArray(list) ? list : []))
      .catch(() =>
        setError("Không thể tải danh sách tài khoản toàn trường. Kiểm tra kết nối và thử lại.")
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadUsers();
  }, [token]);

  useEffect(() => {
    setPage(1);
  }, [search, roleFilter, classFilter]);

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    setCreateError("");
    if (!newUser.full_name.trim() || !newUser.username.trim() || !newUser.password) {
      setCreateError("Điền đầy đủ Họ và tên, Mã tài khoản và Mật khẩu khởi tạo.");
      return;
    }
    if (newUser.password.length < 6) {
      setCreateError("Mật khẩu khởi tạo cần tối thiểu 6 ký tự.");
      return;
    }
    if (newUser.role === "teacher" && newUser.assigned_subjects.length === 0) {
      setCreateError("Chọn ít nhất một bộ môn giảng dạy cho tài khoản Giáo viên.");
      return;
    }

    setCreating(true);
    try {
      await adminCreateUser({
        role: newUser.role,
        full_name: newUser.full_name.trim(),
        class_name: newUser.class_name.trim(),
        username: newUser.username.trim(),
        email: newUser.email.trim(),
        password: newUser.password,
        assigned_subjects: newUser.role === "teacher" ? newUser.assigned_subjects : []
      });
      toast.success(
        `Đã cấp tài khoản ${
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
        password: "",
        assigned_subjects: []
      });
      loadUsers();
    } catch (err) {
      setCreateError(
        err?.message || "Không thể cấp tài khoản. Mã tài khoản hoặc email đã tồn tại."
      );
    } finally {
      setCreating(false);
    }
  };

  const toggleNewUserSubject = (subj) => {
    setNewUser((prev) => {
      const exists = prev.assigned_subjects.includes(subj);
      if (exists) {
        return {
          ...prev,
          assigned_subjects: prev.assigned_subjects.filter((s) => s !== subj)
        };
      }
      if (prev.assigned_subjects.length >= 5) return prev;
      return {
        ...prev,
        assigned_subjects: [...prev.assigned_subjects, subj]
      };
    });
    if (createError) setCreateError("");
  };

  const openSubjectModal = (userObj) => {
    setSubjectModalUser(userObj);
    setSubjectDraft(
      Array.isArray(userObj.assigned_subjects) ? [...userObj.assigned_subjects] : []
    );
    setSubjectError("");
  };

  const toggleDraftSubject = (subj) => {
    setSubjectDraft((prev) => {
      if (prev.includes(subj)) return prev.filter((s) => s !== subj);
      if (prev.length >= 5) return prev;
      return [...prev, subj];
    });
    if (subjectError) setSubjectError("");
  };

  const handleSaveTeacherSubjects = async (e) => {
    e.preventDefault();
    if (!subjectModalUser) return;
    if (subjectDraft.length === 0) {
      setSubjectError("Chọn ít nhất một bộ môn giảng dạy cho tài khoản Giáo viên.");
      return;
    }
    setSavingSubjects(true);
    try {
      await adminUpdateTeacherSubjects(subjectModalUser.id, subjectDraft);
      toast.success(`Đã cập nhật bộ môn giảng dạy cho ${subjectModalUser.username}.`);
      setSubjectModalUser(null);
      loadUsers();
    } catch {
      setSubjectError("Không thể lưu bộ môn giảng dạy. Kiểm tra kết nối và thử lại.");
    } finally {
      setSavingSubjects(false);
    }
  };

  const changeRole = async (userObj, newRole) => {
    const roleLabel = ROLE_META[newRole]?.label || newRole;
    const ok = await confirm({
      title: "Đổi vai trò tài khoản?",
      description: `Chuyển tài khoản "${userObj.username}" sang vai trò "${roleLabel}".`,
      confirmLabel: "Đổi vai trò",
      cancelLabel: "Hủy"
    });
    if (!ok) return;

    try {
      await adminUpdateUserRole(userObj.id, newRole);
      toast.success(`Đã cập nhật vai trò cho ${userObj.username}.`);
      loadUsers();
    } catch {
      toast.error("Không thể cập nhật vai trò cho tài khoản này.");
    }
  };

  const delUser = async (userObj) => {
    const ok = await confirm({
      title: `Xóa tài khoản "${userObj.username}"?`,
      description: `Tài khoản "${userObj.username}" (${userObj.full_name || "Chưa cập nhật tên"}) sẽ bị xóa vĩnh viễn và không thể khôi phục.`,
      confirmLabel: "Xóa tài khoản",
      cancelLabel: "Hủy",
      variant: "danger"
    });
    if (!ok) return;

    try {
      await adminDeleteUser(userObj.id);
      toast.success(`Đã xóa tài khoản ${userObj.username}.`);
      loadUsers();
    } catch (err) {
      toast.error(err?.message || "Không thể xóa tài khoản này.");
    }
  };

  const exportUsersReport = () => {
    if (allUsers.length === 0) {
      toast.warning("Chưa có tài khoản để xuất danh sách.");
      return;
    }
    const rows = [
      ["ho_va_ten", "lop_hoac_to", "ma_tai_khoan", "email", "vai_tro", "bo_mon_giang_day"]
    ];
    allUsers.forEach((u) => {
      rows.push([
        u.full_name || "",
        u.class_name || "",
        u.username || "",
        u.email || "",
        getPrimaryRole(u),
        Array.isArray(u.assigned_subjects) ? u.assigned_subjects.join(", ") : ""
      ]);
    });
    const csv = rows
      .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "danh_sach_tai_khoan_truong.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const countByRole = (r) => allUsers.filter((u) => getPrimaryRole(u) === r).length;

  const classOptions = useMemo(() => {
    const set = new Set();
    allUsers.forEach((u) => {
      const c = String(u.class_name || "").trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [allUsers]);

  const existingUsernames = useMemo(
    () => allUsers.map((u) => u.username).filter(Boolean),
    [allUsers]
  );

  const filteredUsers = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return allUsers.filter((u) => {
      const normalizedRole = getPrimaryRole(u);
      if (roleFilter !== "all" && normalizedRole !== roleFilter) return false;
      if (classFilter !== "all" && String(u.class_name || "").trim() !== classFilter) return false;
      if (!kw) return true;
      return (
        (u.full_name && u.full_name.toLowerCase().includes(kw)) ||
        (u.class_name && u.class_name.toLowerCase().includes(kw)) ||
        (u.username && u.username.toLowerCase().includes(kw)) ||
        (u.email && u.email.toLowerCase().includes(kw))
      );
    });
  }, [allUsers, roleFilter, classFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedUsers = filteredUsers.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Quản lý tài khoản toàn trường</h1>
          <p className="page-sub">
            Cấp tài khoản đơn lẻ hoặc nhập hàng loạt từ Excel cho Giáo viên và Học sinh, phân quyền truy cập và xuất phiếu tài khoản theo lớp.
          </p>
        </div>

        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={loadUsers}>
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
            className="btn btn-secondary"
            onClick={() => setBulkOpen(true)}
          >
            <UploadIcon size={16} />
            <span>Nhập từ Excel</span>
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

      <section aria-label="Thống kê tài khoản toàn trường" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Tổng tài khoản</span>
          <strong className="stat-value">{loading ? "…" : allUsers.length}</strong>
          <span className="stat-note">Toàn trường</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Học sinh THPT</span>
          <strong className="stat-value">{loading ? "…" : countByRole("student")}</strong>
          <span className="stat-note">Cổng Học sinh</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Giáo viên bộ môn</span>
          <strong className="stat-value">{loading ? "…" : countByRole("teacher")}</strong>
          <span className="stat-note">Cổng Giáo viên</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Quản trị viên</span>
          <strong className="stat-value">{loading ? "…" : countByRole("admin")}</strong>
          <span className="stat-note">Cổng Quản trị</span>
        </div>
      </section>

      <div className="filter-bar">
        <div className="field-control filter-bar-search">
          <span className="field-leading-icon">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            aria-label="Tìm theo họ và tên, lớp hoặc mã tài khoản"
            className="field-input has-leading-icon has-trailing-btn"
            placeholder="Ví dụ: Nguyễn Văn An, 12A1, hs12a1_01"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              className="btn-icon field-trailing-btn"
              onClick={() => setSearch("")}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <XIcon size={16} />
            </button>
          ) : null}
        </div>

        <select
          className="field-select"
          style={{ width: "auto" }}
          aria-label="Lọc theo Lớp / Tổ"
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
        >
          <option value="all">Tất cả Lớp / Tổ</option>
          {classOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <div className="segmented" role="group" aria-label="Lọc theo vai trò">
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
          description="Thử xóa bộ lọc hiện tại, chọn Lớp / Tổ khác hoặc nhập danh sách tài khoản mới."
          action={
            search || roleFilter !== "all" || classFilter !== "all" ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch("");
                  setRoleFilter("all");
                  setClassFilter("all");
                }}
              >
                Xóa bộ lọc
              </button>
            ) : null
          }
        />
      ) : (
        <div className="stack-md">
          <div className="surface-card table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Họ và tên</th>
                  <th>Lớp / Tổ</th>
                  <th>Mã tài khoản</th>
                  <th>Email</th>
                  <th>Vai trò</th>
                  <th className="cell-end">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {pagedUsers.map((u) => {
                  const roleKey = getPrimaryRole(u);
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
                        <div className="stack-sm">
                          <span className={`tag ${meta.tagClass}`}>{meta.label}</span>
                          {roleKey === "teacher" ? (
                            <div className="row-wrap">
                              {Array.isArray(u.assigned_subjects) &&
                              u.assigned_subjects.length > 0 ? (
                                u.assigned_subjects.map((sub) => (
                                  <span key={sub} className="tag">
                                    {sub}
                                  </span>
                                ))
                              ) : (
                                <span className="tag tag-warning">Chưa gán môn</span>
                              )}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="cell-end">
                        <div className="cell-actions">
                          {roleKey === "teacher" ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openSubjectModal(u)}
                            >
                              Phân công môn
                            </button>
                          ) : null}

                          <select
                            aria-label={`Đổi vai trò cho ${u.username}`}
                            className="field-select"
                            style={{ width: "auto" }}
                            value={roleKey}
                            onChange={(e) => changeRole(u, e.target.value)}
                            disabled={roleKey === "admin"}
                          >
                            {roleKey === "admin" ? (
                              <option value="admin">Ban giám hiệu / Quản trị</option>
                            ) : null}
                            <option value="student">Học sinh</option>
                            <option value="teacher">Giáo viên</option>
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

          {totalPages > 1 ? (
            <nav className="auth-row" aria-label="Phân trang danh sách tài khoản">
              <span className="page-sub num">
                Hiển thị {(currentPage - 1) * PAGE_SIZE + 1} –{" "}
                {Math.min(currentPage * PAGE_SIZE, filteredUsers.length)} / {filteredUsers.length} tài khoản
              </span>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeftIcon size={15} />
                  <span>Trang trước</span>
                </button>
                <span className="tag num">
                  Trang {currentPage}/{totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <span>Trang sau</span>
                  <ChevronRightIcon size={15} />
                </button>
              </div>
            </nav>
          ) : null}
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
                aria-label="Đóng hộp thoại cấp tài khoản"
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
                  Giáo viên
                </button>
                <button
                  type="button"
                  className={`seg-btn ${newUser.role === "student" ? "is-active" : ""}`}
                  onClick={() => setNewUser({ ...newUser, role: "student" })}
                >
                  Học sinh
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

              {newUser.role === "teacher" ? (
                <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
                  <legend className="field-label">Bộ môn giảng dạy</legend>
                  <div className="row-wrap" role="group" aria-label="Chọn bộ môn giảng dạy">
                    {THPT_SUBJECTS.map((subj) => {
                      const checked = newUser.assigned_subjects.includes(subj);
                      const disabled = !checked && newUser.assigned_subjects.length >= 5;
                      return (
                        <label
                          key={subj}
                          className={`tag ${checked ? "tag-accent" : ""}`}
                          style={{
                            cursor: disabled ? "not-allowed" : "pointer",
                            opacity: disabled ? 0.5 : 1,
                            gap: "6px"
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={() => toggleNewUserSubject(subj)}
                          />
                          <span>{subj}</span>
                        </label>
                      );
                    })}
                  </div>
                  <span className="field-help">
                    Chọn 1 môn chính hoặc tối đa 5 môn kiêm nhiệm ({newUser.assigned_subjects.length}/5).
                  </span>
                </fieldset>
              ) : null}

              <div className="field">
                <label className="field-label" htmlFor="new-acc-class">
                  Lớp / Tổ
                </label>
                <input
                  id="new-acc-class"
                  type="text"
                  className="field-input"
                  placeholder="Ví dụ: 12A1 hoặc Tổ Toán - Tin"
                  value={newUser.class_name}
                  onChange={(e) => setNewUser({ ...newUser, class_name: e.target.value })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="new-acc-username">
                  Mã tài khoản
                </label>
                <input
                  id="new-acc-username"
                  type="text"
                  className="field-input"
                  placeholder="Ví dụ: hs12a1_01"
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
                  placeholder="Ví dụ: an.nguyen@thpt.edu.vn"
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
                  placeholder="Ví dụ: Abc123"
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                  required
                />
                <span className="field-help">Dùng tối thiểu 6 ký tự.</span>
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
                  {creating ? "Đang cấp…" : "Cấp tài khoản"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {subjectModalUser ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-subject-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingSubjects) setSubjectModalUser(null);
          }}
        >
          <div className="modal-panel modal-panel-sm">
            <div className="modal-head">
              <div>
                <h2 id="assign-subject-title">Phân công bộ môn giảng dạy</h2>
                <p className="page-sub">
                  {subjectModalUser.full_name || subjectModalUser.username} (
                  <code>{subjectModalUser.username}</code>)
                </p>
              </div>
              <button
                type="button"
                className="btn-icon"
                disabled={savingSubjects}
                onClick={() => setSubjectModalUser(null)}
                aria-label="Đóng hộp thoại phân công bộ môn"
              >
                <XIcon size={18} />
              </button>
            </div>
            <form className="modal-scroll" onSubmit={handleSaveTeacherSubjects} noValidate>
              <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
                <legend className="field-label">Bộ môn giảng dạy</legend>
                <div className="row-wrap" role="group" aria-label="Chọn bộ môn giảng dạy">
                  {THPT_SUBJECTS.map((subj) => {
                    const checked = subjectDraft.includes(subj);
                    const disabled = !checked && subjectDraft.length >= 5;
                    return (
                      <label
                        key={subj}
                        className={`tag ${checked ? "tag-accent" : ""}`}
                        style={{
                          cursor: disabled ? "not-allowed" : "pointer",
                          opacity: disabled ? 0.5 : 1,
                          gap: "6px"
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleDraftSubject(subj)}
                        />
                        <span>{subj}</span>
                      </label>
                    );
                  })}
                </div>
                <span className="field-help">
                  Giáo viên chỉ xem và quản lý câu hỏi, đề thi, bảng điểm thuộc các môn được gán ({subjectDraft.length}/5).
                </span>
              </fieldset>

              {subjectError ? (
                <div className="field-error" role="alert">
                  {subjectError}
                </div>
              ) : null}

              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={savingSubjects}
                  onClick={() => setSubjectModalUser(null)}
                >
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingSubjects}>
                  {savingSubjects ? "Đang lưu…" : "Lưu phân công"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {bulkOpen ? (
        <BulkUserImportModal
          existingUsernames={existingUsernames}
          onClose={() => setBulkOpen(false)}
          onCompleted={(createdCount) => {
            if (createdCount > 0) {
              loadUsers();
              refreshBrand();
            }
          }}
        />
      ) : null}
    </div>
  );
}
