import React, { useState } from "react";
import { EyeIcon, EyeOffIcon, LockIcon, SaveIcon } from "../components/Icons";
import { useFeedback } from "../components/Feedback";
import { useBrand } from "../context/BrandContext";
import { updateMyProfile, changeMyPassword } from "../services/firebaseApi";
import { getUserAssignedSubjects, isTeacherOnlyUser } from "../constants/thpt2018";

const ROLE_LABELS = {
  student: "Học sinh THPT",
  teacher: "Giáo viên bộ môn",
  admin: "Quản trị nhà trường"
};

export function ProfileSettings({ token, user, onProfileUpdated }) {
  const [fullName, setFullName] = useState(user.full_name || "");
  const [className, setClassName] = useState(user.class_name || "");
  const [savingProfile, setSavingProfile] = useState(false);

  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { toast } = useFeedback();
  const { brand } = useBrand();

  const handleUpdateProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateMyProfile(user.uid || user.id, {
        full_name: fullName,
        email: user.email || "",
        class_name: className
      });
      toast.success(
        isTeacherOnlyUser(user)
          ? "Đã lưu thông tin hồ sơ giáo viên."
          : "Đã lưu thông tin họ tên và lớp học."
      );
      if (onProfileUpdated) onProfileUpdated();
    } catch {
      toast.error("Không thể cập nhật thông tin hồ sơ.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setError("");

    if (!oldPassword || !newPassword) {
      setError("Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp với mật khẩu mới.");
      return;
    }

    setLoading(true);
    try {
      await changeMyPassword(oldPassword, newPassword);
      toast.success("Đã cập nhật mật khẩu thành công.");
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      const msg =
        err?.message || "Không thể đổi mật khẩu. Vui lòng kiểm tra lại mật khẩu cũ.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const rolesText =
    (user.roles || [])
      .map((r) => ROLE_LABELS[r.toLowerCase()] || r)
      .join(", ") || "Học sinh THPT";
  const teacherOnly = isTeacherOnlyUser(user);
  const assignedSubjects = teacherOnly ? getUserAssignedSubjects(user) : [];

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Hồ sơ học sinh & giáo viên</h1>
          <p className="page-sub">
            Cập nhật thông tin họ tên, lớp/tổ chuyên môn và bảo mật mật khẩu tài khoản.
          </p>
        </div>
      </div>

      <div className="split-equal">
        <section className="surface-card stack-md" aria-labelledby="profile-info-heading">
          <h2 id="profile-info-heading">Thông tin trường lớp</h2>
          <dl className="dl-list">
            <div className="dl-row">
              <dt>Tên đăng nhập</dt>
              <dd>
                <code className="code-chip">{user.username}</code>
              </dd>
            </div>
            <div className="dl-row">
              <dt>Địa chỉ email</dt>
              <dd>{user.email || "Chưa cập nhật"}</dd>
            </div>
            <div className="dl-row">
              <dt>Vai trò</dt>
              <dd>
                <span className="tag tag-accent">
                  {teacherOnly && assignedSubjects.length > 0
                    ? `Giáo viên bộ môn · ${assignedSubjects.join(", ")}`
                    : rolesText}
                </span>
              </dd>
            </div>
            {teacherOnly ? (
              <div className="dl-row">
                <dt>Bộ môn phụ trách</dt>
                <dd>
                  {assignedSubjects.length > 0 ? (
                    <div className="row-wrap">
                      {assignedSubjects.map((sub) => (
                        <span key={sub} className="tag">
                          {sub}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="tag tag-warning">Chưa được phân công bộ môn</span>
                  )}
                </dd>
              </div>
            ) : null}
          </dl>

          <form className="stack-md" onSubmit={handleUpdateProfile}>
            <div className="field">
              <label className="field-label" htmlFor="profile-fullname">
                Họ và tên hiển thị trên bảng điểm
              </label>
              <input
                id="profile-fullname"
                type="text"
                className="field-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="profile-class">
                {teacherOnly ? "Đơn vị công tác / Chức vụ" : "Lớp học"}
              </label>
              <input
                id="profile-class"
                type="text"
                list={!teacherOnly && brand.classList?.length > 0 ? "profile-class-options" : undefined}
                className="field-input"
                placeholder={teacherOnly ? "Ví dụ: THPT NKB · GVCN 12A1" : "Ví dụ: 12A1"}
                value={className}
                onChange={(e) => setClassName(e.target.value)}
              />
              {!teacherOnly && brand.classList?.length > 0 ? (
                <datalist id="profile-class-options">
                  {brand.classList.map((cls) => (
                    <option key={cls} value={cls} />
                  ))}
                </datalist>
              ) : null}
            </div>

            <button
              type="submit"
              className="btn btn-secondary"
              disabled={savingProfile}
            >
              <SaveIcon size={16} />
              <span>
                {savingProfile
                  ? "Đang lưu…"
                  : teacherOnly
                    ? "Lưu thông tin hồ sơ"
                    : "Lưu thông tin lớp"}
              </span>
            </button>
          </form>
        </section>

        <section className="surface-card stack-md" aria-labelledby="password-form-heading">
          <h2 id="password-form-heading">Đổi mật khẩu</h2>
          <form className="stack-md" onSubmit={handleChangePassword} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="old-password-input">
                Mật khẩu hiện tại
              </label>
              <div className="field-control">
                <input
                  id="old-password-input"
                  name="oldPassword"
                  type={showOld ? "text" : "password"}
                  autoComplete="current-password"
                  className="field-input has-trailing-btn"
                  placeholder="Nhập mật khẩu đang sử dụng"
                  value={oldPassword}
                  onChange={e => setOldPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="btn-icon field-trailing-btn"
                  onClick={() => setShowOld((v) => !v)}
                  aria-label={showOld ? "Ẩn mật khẩu hiện tại" : "Hiện mật khẩu hiện tại"}
                >
                  {showOld ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                </button>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="new-password-input">
                Mật khẩu mới
              </label>
              <div className="field-control">
                <input
                  id="new-password-input"
                  name="newPassword"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  className="field-input has-trailing-btn"
                  placeholder="Nhập mật khẩu mới"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="btn-icon field-trailing-btn"
                  onClick={() => setShowNew((v) => !v)}
                  aria-label={showNew ? "Ẩn mật khẩu mới" : "Hiện mật khẩu mới"}
                >
                  {showNew ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                </button>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="confirm-password-input">
                Xác nhận mật khẩu mới
              </label>
              <input
                id="confirm-password-input"
                name="confirmPassword"
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                className="field-input"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                aria-invalid={
                  error && newPassword !== confirmPassword ? "true" : undefined
                }
                required
              />
            </div>

            {error ? (
              <div className="field-error" role="alert">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={loading}
              aria-busy={loading ? "true" : undefined}
            >
              <LockIcon size={16} />
              <span>{loading ? "Đang cập nhật…" : "Cập nhật mật khẩu"}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
