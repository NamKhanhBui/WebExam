import React, { useState, useRef, useEffect } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { GraduationCapIcon, EyeIcon, EyeOffIcon, XIcon } from "./Icons";
import { useFeedback } from "./Feedback";
import { useAuth, getHomeRouteByRole, isPathAllowedForRoles } from "../context/AuthContext";
import { useBrand } from "../context/BrandContext";
import {
  loginWithFirebase,
  registerWithFirebase,
  registerTeacherWithInvite,
  sendFirebasePasswordReset
} from "../services/firebaseApi";
import { isFirebaseConfigured } from "../firebase";
import { THPT_SUBJECTS } from "../constants/thpt2018";

function BrandLogoMark({ logoUrl, shortName }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [logoUrl]);
  if (logoUrl && !broken) {
    return (
      <span className="brand-mark" aria-hidden="true" style={{ overflow: "hidden", padding: 2 }}>
        <img
          src={logoUrl}
          alt={`Logo ${shortName}`}
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
          onError={() => setBroken(true)}
        />
      </span>
    );
  }
  return (
    <span className="brand-mark" aria-hidden="true">
      <GraduationCapIcon size={18} />
    </span>
  );
}

export function Login() {
  const [u, setU] = useState(localStorage.getItem("savedUsername") || "");
  const [p, setP] = useState("");
  const [rememberMe, setRememberMe] = useState(!!localStorage.getItem("savedUsername"));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotNotice, setForgotNotice] = useState("");
  const userRef = useRef(null);

  const navigate = useNavigate();
  const location = useLocation();
  const { completeLogin } = useAuth();
  const { brand } = useBrand();
  const { toast } = useFeedback();

  useEffect(() => {
    document.title = `Đăng nhập : ${brand.schoolName}`;
  }, [brand.schoolName]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (!u.trim() || !p) {
      setError("Nhập đầy đủ tên đăng nhập và mật khẩu.");
      userRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const { token, user: loggedUser } = await loginWithFirebase(u.trim(), p);

      if (rememberMe) {
        localStorage.setItem("savedUsername", u.trim());
      } else {
        localStorage.removeItem("savedUsername");
      }
      localStorage.removeItem("savedPassword");

      completeLogin(token, loggedUser);

      const requestedPath = location.state?.from;
      const targetRoute =
        requestedPath && isPathAllowedForRoles(requestedPath, loggedUser?.roles)
          ? requestedPath
          : getHomeRouteByRole(loggedUser?.roles);

      navigate(targetRoute, { replace: true });
    } catch (err) {
      const serverMessage =
        err?.message || "Sai tên đăng nhập hoặc mật khẩu. Kiểm tra lại thông tin và thử lại.";
      setError(serverMessage);
      toast.error(serverMessage);
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(e) {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setForgotNotice("Nhập địa chỉ email hoặc tên đăng nhập đã đăng ký.");
      return;
    }
    try {
      const sentEmail = await sendFirebasePasswordReset(forgotEmail.trim());
      setForgotNotice(
        `Đã gửi liên kết đặt lại mật khẩu tới ${sentEmail}. Kiểm tra hộp thư đến hoặc thư rác.`
      );
    } catch (err) {
      setForgotNotice(err?.message || "Không thể gửi yêu cầu đặt lại mật khẩu lúc này.");
    }
  }

  return (
    <main className="auth-shell">
      <div className="surface-card auth-panel">
        <div className="auth-header">
          <Link to="/" className="auth-brand-link" aria-label={`Về trang chủ ${brand.schoolName}`}>
            <BrandLogoMark logoUrl={brand.logoUrl} shortName={brand.shortName} />
            <span className="brand-text">{brand.schoolName}</span>
          </Link>
          <h1>Đăng nhập hệ thống</h1>
          <p className="page-sub">
            {brand.academicYear ? `Năm học ${brand.academicYear} · ` : ""}
            Hệ thống tự động chuyển về đúng phân khu Học sinh, Giáo viên hoặc Quản trị.
          </p>
        </div>

        {!isFirebaseConfigured ? (
          <div className="field-error" role="alert">
            Hệ thống chưa được kết nối máy chủ dữ liệu. Liên hệ Quản trị viên để hoàn tất cấu hình.
          </div>
        ) : null}

        <form className="stack-md" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="login-username">
              Tên đăng nhập hoặc email
            </label>
            <input
              ref={userRef}
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              className="field-input"
              placeholder="Nhập mã học sinh, giáo viên hoặc quản trị"
              value={u}
              onChange={(e) => setU(e.target.value)}
              aria-invalid={error ? "true" : undefined}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="login-password">
              Mật khẩu
            </label>
            <div className="field-control">
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                className="field-input has-trailing-btn"
                placeholder="Nhập mật khẩu"
                value={p}
                onChange={(e) => setP(e.target.value)}
                aria-invalid={error ? "true" : undefined}
                required
              />
              <button
                type="button"
                className="btn-icon field-trailing-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              >
                {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </button>
            </div>
          </div>

          <div className="auth-row">
            <label className="check-label">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>Ghi nhớ tài khoản</span>
            </label>
            <button
              type="button"
              className="text-action"
              onClick={() => {
                setForgotNotice("");
                setShowForgotModal(true);
              }}
            >
              Quên mật khẩu?
            </button>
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
            {loading ? "Đang đăng nhập…" : "Đăng nhập vào cổng"}
          </button>
        </form>

        {brand.allowSelfRegister ? (
          <div className="auth-foot">
            Chưa có tài khoản?{" "}
            <Link to="/register" className="text-action">
              Đăng ký tài khoản Học sinh
            </Link>
          </div>
        ) : null}

        {brand.supportContact ? (
          <p className="field-help" style={{ textAlign: "center", marginTop: "8px" }}>
            Hỗ trợ tài khoản: {brand.supportContact}
          </p>
        ) : null}
      </div>

      {showForgotModal ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowForgotModal(false);
          }}
        >
          <div className="modal-panel modal-panel-sm">
            <div className="modal-head">
              <h2 id="forgot-modal-title">Cấp lại mật khẩu</h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowForgotModal(false)}
                aria-label="Đóng hộp thoại"
              >
                <XIcon size={18} />
              </button>
            </div>
            <form
              className="modal-scroll"
              data-endpoint=""
              onSubmit={handleForgotSubmit}
              noValidate
            >
              <p className="page-sub">
                Nhập email đã đăng ký tài khoản để kiểm tra phương thức cấp lại mật khẩu.
              </p>
              <div className="field">
                <label className="field-label" htmlFor="forgot-email">
                  Địa chỉ email
                </label>
                <input
                  id="forgot-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  className="field-input"
                  placeholder="hocsinh@thpt.edu.vn"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  required
                />
              </div>
              <p className="field-help" aria-live="polite">
                {forgotNotice}
              </p>
              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowForgotModal(false)}
                >
                  Đóng
                </button>
                <button type="submit" className="btn btn-primary">
                  Kiểm tra
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </main>
  );
}

export function Register() {
  const [accountType, setAccountType] = useState("student");
  const [form, setForm] = useState({
    u: "",
    fn: "",
    cls: "",
    subject: "",
    p: "",
    cp: "",
    email: "",
    inviteCode: ""
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const navigate = useNavigate();
  const { brand } = useBrand();
  const { toast } = useFeedback();

  useEffect(() => {
    document.title = `Đăng ký : ${brand.schoolName}`;
  }, [brand.schoolName]);

  const isTeacherReg = accountType === "teacher";

  if (!brand.allowSelfRegister) {
    return (
      <main className="auth-shell">
        <div className="surface-card auth-panel stack-md">
          <div className="auth-header">
            <Link to="/" className="auth-brand-link" aria-label={`Về trang chủ ${brand.schoolName}`}>
              <BrandLogoMark logoUrl={brand.logoUrl} shortName={brand.shortName} />
              <span className="brand-text">{brand.schoolName}</span>
            </Link>
            <h1>Nhà trường cấp tài khoản theo danh sách lớp</h1>
            <p className="page-sub">
              Cổng tự đăng ký hiện đang đóng. Nhận tên đăng nhập và mật khẩu từ Giáo viên chủ nhiệm hoặc liên hệ bộ phận quản trị để được cấp tài khoản.
            </p>
          </div>

          {brand.supportContact ? (
            <div className="surface-card">
              <p className="page-sub">Đầu mối hỗ trợ: {brand.supportContact}</p>
            </div>
          ) : null}

          <Link to="/login" className="btn btn-primary btn-block">
            Quay lại đăng nhập
          </Link>
        </div>
      </main>
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    if (!form.u.trim() || !form.fn.trim() || !form.email.trim() || !form.p) {
      setError("Điền đầy đủ họ tên, tên đăng nhập, email và mật khẩu.");
      return;
    }

    if (isTeacherReg && !form.subject) {
      setError("Vui lòng chọn môn học giảng dạy.");
      return;
    }

    if (form.p.length < 6) {
      setError("Mật khẩu cần tối thiểu 6 ký tự.");
      return;
    }

    if (form.p !== form.cp) {
      setError("Mật khẩu xác nhận không khớp với mật khẩu đã nhập.");
      return;
    }

    if (isTeacherReg) {
      if (!form.inviteCode.trim()) {
        setError("Nhập mã mời giáo viên do nhà trường cấp.");
        return;
      }
      setLoading(true);
      try {
        const res = await registerTeacherWithInvite({
          full_name: form.fn.trim(),
          subject: form.subject,
          username: form.u.trim(),
          email: form.email.trim(),
          password: form.p,
          invite_code: form.inviteCode.trim()
        });
        toast.success(
          `Đã tạo tài khoản Giáo viên môn ${res?.subject || form.subject}. Bạn có thể đăng nhập ngay.`
        );
        navigate("/login", { replace: true });
      } catch (err) {
        setError(
          err?.message || "Không thể đăng ký tài khoản Giáo viên. Kiểm tra lại mã mời và thông tin."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      await registerWithFirebase({
        username: form.u.trim(),
        password: form.p,
        email: form.email.trim(),
        full_name: form.fn.trim(),
        class_name: form.cls.trim(),
        role: "student"
      });
      toast.success("Đã tạo tài khoản Học sinh.");
      navigate("/login", { replace: true });
    } catch (err) {
      const msg = err?.message || "Không thể đăng ký. Tên đăng nhập hoặc email đã được sử dụng.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-shell">
      <div className="surface-card auth-panel">
        <div className="auth-header">
          <Link to="/" className="auth-brand-link" aria-label={`Về trang chủ ${brand.schoolName}`}>
            <BrandLogoMark logoUrl={brand.logoUrl} shortName={brand.shortName} />
            <span className="brand-text">{brand.schoolName}</span>
          </Link>
          <h1>{isTeacherReg ? "Đăng ký Giáo viên bộ môn" : "Đăng ký Học sinh THPT"}</h1>
          <p className="page-sub">
            {isTeacherReg
              ? "Sử dụng Mã mời nhà trường để kích hoạt quyền truy cập Cổng Giáo viên (/teacher)."
              : "Tạo tài khoản Học sinh để tham gia luyện đề và kiểm tra tại Cổng Học sinh (/student)."}
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Chọn đối tượng đăng ký">
          <button
            type="button"
            role="tab"
            aria-selected={!isTeacherReg}
            className={`seg-btn ${!isTeacherReg ? "is-active" : ""}`}
            onClick={() => {
              setAccountType("student");
              setError("");
            }}
          >
            Học sinh THPT
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isTeacherReg}
            className={`seg-btn ${isTeacherReg ? "is-active" : ""}`}
            onClick={() => {
              setAccountType("teacher");
              setError("");
            }}
          >
            Giáo viên (Mã mời)
          </button>
        </div>

        <form className="stack-md" onSubmit={handleSubmit} noValidate>
          <div className="split-equal">
            <div className="field">
              <label className="field-label" htmlFor="reg-fullname">
                {isTeacherReg ? "Họ và tên giáo viên" : "Họ và tên học sinh"}
              </label>
              <input
                id="reg-fullname"
                name="full_name"
                type="text"
                autoComplete="name"
                className="field-input"
                placeholder={isTeacherReg ? "Ví dụ: Nguyễn Minh Anh" : "Ví dụ: Trần Minh Khôi"}
                value={form.fn}
                onChange={(e) => setForm({ ...form, fn: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor={isTeacherReg ? "reg-subject" : "reg-classname"}>
                {isTeacherReg ? "Môn học giảng dạy" : "Lớp (Khối 10/11/12)"}
              </label>
              {isTeacherReg ? (
                <select
                  id="reg-subject"
                  name="subject"
                  className="field-select"
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  required
                >
                  <option value="">-- Chọn môn học --</option>
                  {THPT_SUBJECTS.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input
                    id="reg-classname"
                    name="class_name"
                    type="text"
                    list={brand.classList?.length > 0 ? "school-class-options" : undefined}
                    className="field-input"
                    placeholder="Ví dụ: 12A1"
                    value={form.cls}
                    onChange={(e) => setForm({ ...form, cls: e.target.value })}
                  />
                  {brand.classList?.length > 0 ? (
                    <datalist id="school-class-options">
                      {brand.classList.map((cls) => (
                        <option key={cls} value={cls} />
                      ))}
                    </datalist>
                  ) : null}
                </>
              )}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-username">
              Tên đăng nhập
            </label>
            <input
              id="reg-username"
              name="username"
              type="text"
              autoComplete="username"
              className="field-input"
              placeholder={isTeacherReg ? "Ví dụ: gvtoan01" : "Mã học sinh hoặc tên viết liền"}
              value={form.u}
              onChange={(e) => setForm({ ...form, u: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-email">
              Email
            </label>
            <input
              id="reg-email"
              name="email"
              type="email"
              autoComplete="email"
              className="field-input"
              placeholder={isTeacherReg ? "giaovien@thpt.edu.vn" : "hocsinh@thpt.edu.vn"}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
            />
          </div>

          {isTeacherReg ? (
            <div className="field">
              <label className="field-label" htmlFor="reg-invite">
                Mã mời giáo viên (do nhà trường cấp)
              </label>
              <input
                id="reg-invite"
                name="invite_code"
                type="text"
                className="field-input"
                placeholder="Nhập mã mời nhà trường"
                value={form.inviteCode}
                onChange={(e) => setForm({ ...form, inviteCode: e.target.value })}
                required
              />
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="reg-password">
              Mật khẩu
            </label>
            <div className="field-control">
              <input
                id="reg-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                className="field-input has-trailing-btn"
                placeholder="Tối thiểu 6 ký tự"
                value={form.p}
                onChange={(e) => setForm({ ...form, p: e.target.value })}
                required
              />
              <button
                type="button"
                className="btn-icon field-trailing-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              >
                {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </button>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-confirm">
              Xác nhận mật khẩu
            </label>
            <div className="field-control">
              <input
                id="reg-confirm"
                name="confirm_password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                className="field-input has-trailing-btn"
                placeholder="Nhập lại mật khẩu"
                value={form.cp}
                onChange={(e) => setForm({ ...form, cp: e.target.value })}
                aria-invalid={error && form.p !== form.cp ? "true" : undefined}
                required
              />
              <button
                type="button"
                className="btn-icon field-trailing-btn"
                onClick={() => setShowConfirmPassword((v) => !v)}
                aria-label={showConfirmPassword ? "Ẩn mật khẩu xác nhận" : "Hiện mật khẩu xác nhận"}
              >
                {showConfirmPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </button>
            </div>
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
            {loading ? "Đang tạo tài khoản…" : "Hoàn tất đăng ký"}
          </button>
        </form>

        <div className="auth-foot">
          Đã có tài khoản?{" "}
          <Link to="/login" className="text-action">
            Quay lại đăng nhập
          </Link>
        </div>
      </div>
    </main>
  );
}
