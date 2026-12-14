import React, { useState, useEffect, useCallback } from "react";
import {
  listTeacherInvites,
  createTeacherInvite,
  updateTeacherInvite,
  deleteTeacherInvite
} from "../../services/firebaseApi";
import { useFeedback, EmptyState, ErrorState, TableSkeleton } from "../../components/Feedback";
import {
  PlusCircleIcon,
  RefreshCwIcon,
  TrashIcon,
  LockIcon,
  CheckCircleIcon,
  ShieldIcon
} from "../../components/Icons";

function getInviteStatusMeta(invite) {
  if (invite.active === false) {
    return { label: "Đã khóa", tagClass: "tag-danger" };
  }
  if (invite.expires_at) {
    const expMs = Date.parse(invite.expires_at);
    if (Number.isFinite(expMs) && Date.now() > expMs) {
      return { label: "Hết hạn", tagClass: "tag-warning" };
    }
  }
  const maxUses = Number(invite.max_uses || 0);
  const usedCount = Number(invite.used_count || 0);
  if (maxUses > 0 && usedCount >= maxUses) {
    return { label: "Hết lượt", tagClass: "tag-warning" };
  }
  return { label: "Đang mở", tagClass: "tag-success" };
}

function formatDateVi(iso) {
  if (!iso) return "Không giới hạn";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Không giới hạn";
  return d.toLocaleDateString("vi-VN");
}

export function TeacherInviteCodesPanel({ defaultSchoolName = "" }) {
  const { toast, confirm } = useFeedback();
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyCode, setBusyCode] = useState("");

  const [schoolName, setSchoolName] = useState(defaultSchoolName);
  const [customCode, setCustomCode] = useState("");
  const [maxUses, setMaxUses] = useState("0");
  const [expiresAt, setExpiresAt] = useState("");

  useEffect(() => {
    if (!schoolName && defaultSchoolName) {
      setSchoolName(defaultSchoolName);
    }
  }, [defaultSchoolName]);

  const loadInvites = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await listTeacherInvites();
      setInvites(list);
    } catch (err) {
      setError(err?.message || "Không thể tải danh sách mã mời giáo viên.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInvites();
  }, [loadInvites]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const cleanSchool = schoolName.trim();
    if (!cleanSchool) {
      toast.error("Nhập tên trường áp dụng trước khi tạo mã mời.");
      return;
    }

    setCreating(true);
    try {
      const created = await createTeacherInvite({
        school_name: cleanSchool,
        code: customCode.trim(),
        max_uses: Number(maxUses) || 0,
        expires_at: expiresAt
      });
      setInvites((prev) => [created, ...prev]);
      setCustomCode("");
      setMaxUses("0");
      setExpiresAt("");
      toast.success(`Đã tạo mã mời ${created.code} cho ${created.school_name}.`);
    } catch (err) {
      toast.error(err?.message || "Không thể tạo mã mời giáo viên.");
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(`Đã sao chép mã mời ${code}.`);
    } catch {
      toast.info(`Mã mời: ${code}`);
    }
  };

  const handleToggleActive = async (invite) => {
    setBusyCode(invite.code);
    try {
      const updated = await updateTeacherInvite({
        code: invite.code,
        active: !invite.active
      });
      setInvites((prev) =>
        prev.map((item) => (item.code === updated.code ? updated : item))
      );
      toast.success(
        updated.active
          ? `Đã mở lại mã mời ${updated.code}.`
          : `Đã tạm khóa mã mời ${updated.code}.`
      );
    } catch (err) {
      toast.error(err?.message || "Không thể cập nhật trạng thái mã mời.");
    } finally {
      setBusyCode("");
    }
  };

  const handleDelete = async (invite) => {
    const ok = await confirm({
      title: `Xóa mã mời ${invite.code}?`,
      message: `Các tài khoản Giáo viên đã đăng ký trước đó vẫn hoạt động bình thường, nhưng mã mời của "${invite.school_name}" sẽ không thể dùng để đăng ký thêm.`,
      confirmText: "Xóa mã mời",
      danger: true
    });
    if (!ok) return;

    setBusyCode(invite.code);
    try {
      await deleteTeacherInvite(invite.code);
      setInvites((prev) => prev.filter((item) => item.code !== invite.code));
      toast.success(`Đã xóa mã mời ${invite.code}.`);
    } catch (err) {
      toast.error(err?.message || "Không thể xóa mã mời.");
    } finally {
      setBusyCode("");
    }
  };

  return (
    <section
      className="az-card stack-md"
      aria-labelledby="teacher-invites-heading"
    >
      <div className="az-card-head" style={{ flexWrap: "wrap", gap: "10px" }}>
        <div>
          <h2 id="teacher-invites-heading" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldIcon size={18} />
            <span>Mã mời đăng ký Giáo viên theo từng trường</span>
          </h2>
          <p className="page-sub">
            Tạo mã mời riêng cho từng trường. Giáo viên nhập mã này và chọn môn học giảng dạy tại trang /register để tự kích hoạt tài khoản đúng bộ môn.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={loadInvites}
          disabled={loading}
        >
          <RefreshCwIcon size={15} />
          <span>Làm mới</span>
        </button>
      </div>

      <form className="surface-card stack-md" onSubmit={handleCreate} noValidate>
        <div className="split-equal">
          <div className="field">
            <label className="field-label" htmlFor="invite-school-name">
              Tên trường áp dụng
            </label>
            <input
              id="invite-school-name"
              type="text"
              className="field-input"
              placeholder="Ví dụ: THPT Nguyễn Khánh Bình"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              maxLength={120}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="invite-custom-code">
              Mã mời (để trống để tự sinh ngẫu nhiên)
            </label>
            <input
              id="invite-custom-code"
              type="text"
              className="field-input"
              placeholder="Ví dụ: GV-THPTNKB-2026"
              value={customCode}
              onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
              maxLength={32}
            />
          </div>
        </div>

        <div className="split-equal">
          <div className="field">
            <label className="field-label" htmlFor="invite-max-uses">
              Giới hạn số giáo viên (0 = không giới hạn)
            </label>
            <input
              id="invite-max-uses"
              type="number"
              min="0"
              max="10000"
              className="field-input"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="invite-expires-at">
              Ngày hết hạn (tùy chọn)
            </label>
            <input
              id="invite-expires-at"
              type="date"
              className="field-input"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
            />
          </div>
        </div>

        <div className="row-wrap" style={{ justifyContent: "flex-end" }}>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={creating}
            aria-busy={creating ? "true" : undefined}
          >
            <PlusCircleIcon size={16} />
            <span>{creating ? "Đang tạo mã…" : "Tạo mã mời Giáo viên"}</span>
          </button>
        </div>
      </form>

      {loading ? (
        <TableSkeleton rows={3} cols={5} />
      ) : error ? (
        <ErrorState
          title="Chưa tải được danh sách mã mời"
          description={error}
          onRetry={loadInvites}
        />
      ) : invites.length === 0 ? (
        <EmptyState
          title="Chưa có mã mời giáo viên nào"
          description="Điền tên trường ở biểu mẫu phía trên và bấm Tạo mã mời Giáo viên để cấp mã cho giáo viên tự đăng ký."
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã mời</th>
                <th>Trường áp dụng</th>
                <th>Lượt sử dụng</th>
                <th>Hạn dùng</th>
                <th>Trạng thái</th>
                <th style={{ textAlign: "right" }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {invites.map((inv) => {
                const status = getInviteStatusMeta(inv);
                const isBusy = busyCode === inv.code;
                return (
                  <tr key={inv.code}>
                    <td>
                      <button
                        type="button"
                        className="code-chip"
                        onClick={() => handleCopy(inv.code)}
                        title="Bấm để sao chép mã mời"
                        style={{ cursor: "pointer", border: "none" }}
                      >
                        {inv.code}
                      </button>
                    </td>
                    <td>{inv.school_name || "—"}</td>
                    <td>
                      {inv.used_count} / {inv.max_uses > 0 ? inv.max_uses : "∞"}
                    </td>
                    <td>{formatDateVi(inv.expires_at)}</td>
                    <td>
                      <span className={`tag ${status.tagClass}`}>{status.label}</span>
                    </td>
                    <td>
                      <div className="row-wrap" style={{ justifyContent: "flex-end", gap: "6px" }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => handleCopy(inv.code)}
                        >
                          Sao chép
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => handleToggleActive(inv)}
                          disabled={isBusy}
                        >
                          {inv.active ? <LockIcon size={14} /> : <CheckCircleIcon size={14} />}
                          <span>{inv.active ? "Khóa" : "Mở"}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDelete(inv)}
                          disabled={isBusy}
                          aria-label={`Xóa mã mời ${inv.code}`}
                        >
                          <TrashIcon size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
