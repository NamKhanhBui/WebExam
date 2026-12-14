import React, { useState, useEffect, useRef } from "react";
import { useBrand } from "../../context/BrandContext";
import {
  BRAND_ACCENT_PRESETS,
  normalizeClassList
} from "../../brandConfig";
import { uploadBrandLogoToStorage } from "../../services/firebaseApi";
import { useFeedback } from "../../components/Feedback";
import {
  SaveIcon,
  UploadIcon,
  TrashIcon,
  RefreshCwIcon,
  GraduationCapIcon,
  XIcon,
  PlusCircleIcon
} from "../../components/Icons";
import { TeacherInviteCodesPanel } from "./TeacherInviteCodesPanel";

export function AdminSettingsPage() {
  const { brand, updateBrand, resetBrand } = useBrand();
  const { toast, confirm } = useFeedback();

  const [form, setForm] = useState({
    schoolName: brand.schoolName,
    shortName: brand.shortName,
    logoUrl: brand.logoUrl,
    accentHue: brand.accentHue,
    academicYear: brand.academicYear,
    supportContact: brand.supportContact,
    allowSelfRegister: brand.allowSelfRegister,
    classList: brand.classList || []
  });
  const [classInput, setClassInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    setForm({
      schoolName: brand.schoolName,
      shortName: brand.shortName,
      logoUrl: brand.logoUrl,
      accentHue: brand.accentHue,
      academicYear: brand.academicYear,
      supportContact: brand.supportContact,
      allowSelfRegister: brand.allowSelfRegister,
      classList: brand.classList || []
    });
    setLogoBroken(false);
  }, [brand]);

  const handleAddClasses = () => {
    if (!classInput.trim()) return;
    const merged = normalizeClassList([...form.classList, ...normalizeClassList(classInput)]);
    setForm((prev) => ({ ...prev, classList: merged }));
    setClassInput("");
  };

  const handleQuickGradeClasses = (grade) => {
    const generated = ["A1", "A2", "A3", "A4", "A5"].map((suffix) => `${grade}${suffix}`);
    const merged = normalizeClassList([...form.classList, ...generated]);
    setForm((prev) => ({ ...prev, classList: merged }));
  };

  const handleRemoveClass = (cls) => {
    setForm((prev) => ({
      ...prev,
      classList: prev.classList.filter((item) => item !== cls)
    }));
  };

  const handleLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingLogo(true);
    try {
      const url = await uploadBrandLogoToStorage(file);
      setForm((prev) => ({ ...prev, logoUrl: url }));
      setLogoBroken(false);
      toast.success("Đã tải logo đơn vị lên. Bấm Lưu cấu hình để áp dụng.");
    } catch (err) {
      toast.error(
        err?.message || "Chưa tải được logo lên. Kiểm tra kết nối mạng và thử lại."
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.schoolName.trim() || !form.shortName.trim()) {
      toast.error("Nhập tên đơn vị và tên viết tắt trước khi lưu.");
      return;
    }

    const finalClasses = classInput.trim()
      ? normalizeClassList([...form.classList, ...normalizeClassList(classInput)])
      : form.classList;

    setSaving(true);
    try {
      await updateBrand({
        ...form,
        classList: finalClasses
      });
      if (classInput.trim()) setClassInput("");
      toast.success("Đã lưu cấu hình nhà trường.");
    } catch {
      toast.error("Chưa lưu được cấu hình. Kiểm tra kết nối mạng và bấm Lưu cấu hình lại.");
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    const accepted = await confirm({
      title: "Khôi phục cấu hình thương hiệu mặc định?",
      description:
        "Tên đơn vị, logo và màu chủ đạo tùy chỉnh sẽ trở về mặc định ban đầu. Đề thi, câu hỏi và tài khoản trong hệ thống vẫn giữ nguyên.",
      confirmLabel: "Khôi phục mặc định",
      cancelLabel: "Hủy",
      variant: "danger"
    });
    if (!accepted) return;

    setSaving(true);
    try {
      await resetBrand();
      toast.success("Đã khôi phục cấu hình mặc định.");
    } catch {
      toast.error("Chưa khôi phục được cấu hình. Kiểm tra kết nối mạng và thử lại.");
    } finally {
      setSaving(false);
    }
  };

  const previewStyle = {
    "--brand-hue": String(form.accentHue),
    "--color-accent": `oklch(52% 0.18 ${form.accentHue})`,
    "--color-accent-wash": `oklch(94.8% 0.03 ${form.accentHue})`,
    "--color-accent-text": `oklch(37% 0.15 ${form.accentHue})`,
    "--color-accent-deep": `oklch(45% 0.19 ${form.accentHue})`,
    "--color-accent-edge": `oklch(39% 0.15 ${form.accentHue})`
  };

  return (
    <div className="stack-lg">
    <form className="stack-lg" onSubmit={handleSubmit} noValidate>
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Cấu hình nhà trường</h1>
          <p className="page-sub">
            Tùy chỉnh tên đơn vị, logo, màu chủ đạo, danh mục lớp học và quyền tự đăng ký tài khoản.
          </p>
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || uploadingLogo}
          aria-busy={saving ? "true" : undefined}
        >
          <SaveIcon size={16} />
          <span>{saving ? "Đang lưu…" : "Lưu cấu hình"}</span>
        </button>
      </div>

      {/* Nhóm 1: Nhận diện đơn vị */}
      <section className="az-card stack-md" aria-labelledby="settings-identity-heading">
        <h2 id="settings-identity-heading">Nhận diện đơn vị</h2>
        <div className="split-equal">
          <div className="field">
            <label className="field-label" htmlFor="school-name">
              Tên trường / trung tâm
            </label>
            <input
              id="school-name"
              type="text"
              className="field-input"
              placeholder="Ví dụ: Trường THPT Chuyên Lê Hồng Phong"
              value={form.schoolName}
              onChange={(e) => setForm((prev) => ({ ...prev, schoolName: e.target.value }))}
              maxLength={160}
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="school-short-name">
              Tên viết tắt (hiển thị ở thanh bên)
            </label>
            <input
              id="school-short-name"
              type="text"
              className="field-input"
              placeholder="Ví dụ: THPT Lê Hồng Phong"
              value={form.shortName}
              onChange={(e) => setForm((prev) => ({ ...prev, shortName: e.target.value }))}
              maxLength={60}
              required
            />
          </div>
        </div>

        <div className="split-equal">
          <div className="field">
            <label className="field-label" htmlFor="academic-year">
              Năm học
            </label>
            <input
              id="academic-year"
              type="text"
              className="field-input"
              placeholder="Ví dụ: 2026 - 2027"
              value={form.academicYear}
              onChange={(e) => setForm((prev) => ({ ...prev, academicYear: e.target.value }))}
              maxLength={40}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="support-contact">
              Thông tin liên hệ hỗ trợ (hiển thị ở trang đăng nhập)
            </label>
            <input
              id="support-contact"
              type="text"
              className="field-input"
              placeholder="Ví dụ: Phòng Giáo vụ · Zalo 0901 234 567"
              value={form.supportContact}
              onChange={(e) => setForm((prev) => ({ ...prev, supportContact: e.target.value }))}
              maxLength={200}
            />
          </div>
        </div>
      </section>

      {/* Nhóm 2: Logo & Màu chủ đạo */}
      <section className="az-card stack-md" aria-labelledby="settings-visual-heading">
        <h2 id="settings-visual-heading">Logo và màu chủ đạo</h2>
        <div className="split-equal">
          <div className="surface-card stack-md">
            <div className="row-wrap" style={{ alignItems: "center", gap: "16px" }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: "10px",
                  border: "1px solid var(--color-rule)",
                  background: "var(--color-paper-2)",
                  display: "grid",
                  placeItems: "center",
                  overflow: "hidden",
                  flexShrink: 0
                }}
              >
                {form.logoUrl && !logoBroken ? (
                  <img
                    src={form.logoUrl}
                    alt={`Logo ${form.shortName}`}
                    style={{ width: "100%", height: "100%", objectFit: "contain", padding: 4 }}
                    onError={() => setLogoBroken(true)}
                  />
                ) : (
                  <GraduationCapIcon size={26} />
                )}
              </div>
              <div className="stack-xs">
                <strong>Logo đơn vị</strong>
                <span className="page-sub">Định dạng PNG, JPG, WEBP hoặc SVG, tối đa 2 MB.</span>
              </div>
            </div>

            <div className="row-wrap" style={{ gap: "10px" }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                style={{ display: "none" }}
                onChange={handleLogoUpload}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingLogo}
              >
                <UploadIcon size={15} />
                <span>{uploadingLogo ? "Đang tải lên…" : "Tải logo lên"}</span>
              </button>
              {form.logoUrl ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, logoUrl: "" }));
                    setLogoBroken(false);
                  }}
                >
                  <TrashIcon size={15} />
                  <span>Gỡ logo</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="surface-card stack-md" style={previewStyle}>
            <strong>Tông màu học thuật</strong>
            <div className="row-wrap" role="radiogroup" aria-label="Chọn tông màu chủ đạo" style={{ gap: "8px" }}>
              {BRAND_ACCENT_PRESETS.map((preset) => {
                const selected = Number(form.accentHue) === preset.hue;
                return (
                  <button
                    key={preset.hue}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`btn btn-sm ${selected ? "btn-primary" : "btn-secondary"}`}
                    style={
                      selected
                        ? {
                            background: `oklch(52% 0.18 ${preset.hue})`,
                            borderColor: `oklch(45% 0.19 ${preset.hue})`
                          }
                        : undefined
                    }
                    onClick={() => setForm((prev) => ({ ...prev, accentHue: preset.hue }))}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "999px",
                        background: `oklch(52% 0.18 ${preset.hue})`,
                        border: "1px solid rgba(255,255,255,0.7)",
                        display: "inline-block"
                      }}
                    />
                    <span>
                      {preset.name} ({preset.code})
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              className="row-wrap"
              style={{
                padding: "12px",
                borderRadius: "8px",
                background: "var(--color-paper-2)",
                border: "1px solid var(--color-rule)",
                alignItems: "center",
                gap: "10px"
              }}
            >
              <span className="page-sub">Xem trước:</span>
              <span className="tag tag-accent">Năm học {form.academicYear || "2026 - 2027"}</span>
              <span
                className="btn btn-primary btn-sm"
                style={{ pointerEvents: "none" }}
                aria-hidden="true"
              >
                Vào phòng luyện đề
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Nhóm 3: Danh mục lớp học */}
      <section className="az-card stack-md" aria-labelledby="settings-classes-heading">
        <div className="az-card-head" style={{ flexWrap: "wrap", gap: "10px" }}>
          <div className="stack-xs">
            <h2 id="settings-classes-heading">Danh mục lớp học</h2>
            <p className="page-sub">
              Học sinh chọn đúng tên lớp trong danh mục khi đăng ký hoặc cập nhật hồ sơ.
            </p>
          </div>
          <div className="row-wrap" style={{ gap: "8px" }}>
            {[10, 11, 12].map((grade) => (
              <button
                key={grade}
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleQuickGradeClasses(grade)}
              >
                <PlusCircleIcon size={14} />
                <span>Thêm nhanh Khối {grade}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="school-classes-input">
            Nhập danh sách lớp
          </label>
          <div className="row-wrap" style={{ gap: "10px", alignItems: "stretch" }}>
            <input
              id="school-classes-input"
              type="text"
              className="field-input"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Ví dụ: 10A1, 10A2, 11A1, 12A1, 12A2"
              value={classInput}
              onChange={(e) => setClassInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddClasses();
                }
              }}
            />
            <button type="button" className="btn btn-secondary" onClick={handleAddClasses}>
              Thêm nhanh lớp
            </button>
          </div>
          <span className="field-help">
            Tách các lớp bằng dấu phẩy hoặc chấm phẩy. Hệ thống tự viết in hoa và loại trùng.
          </span>
        </div>

        {form.classList.length > 0 ? (
          <div className="row-wrap" style={{ gap: "8px" }}>
            {form.classList.map((cls) => (
              <span
                key={cls}
                className="tag"
                style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <span>{cls}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveClass(cls)}
                  aria-label={`Xóa lớp ${cls} khỏi danh mục`}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    color: "inherit",
                    display: "inline-flex",
                    alignItems: "center"
                  }}
                >
                  <XIcon size={13} />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="page-sub">
            Chưa có lớp nào trong danh mục. Khi để trống, học sinh sẽ tự nhập tên lớp.
          </p>
        )}
      </section>

      {/* Nhóm 4: Quyền truy cập & Khôi phục */}
      <section className="az-card stack-md" aria-labelledby="settings-access-heading">
        <h2 id="settings-access-heading">Quyền truy cập</h2>
        <div className="surface-card stack-xs">
          <label className="check-label" style={{ fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={Boolean(form.allowSelfRegister)}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, allowSelfRegister: e.target.checked }))
              }
            />
            <span>Cho phép học sinh tự đăng ký tài khoản</span>
          </label>
          <p className="page-sub">
            Khi tắt, chỉ học sinh đã được nhà trường cấp tài khoản mới đăng nhập được.
          </p>
        </div>

        <div className="az-card-head" style={{ flexWrap: "wrap", gap: "12px" }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleResetDefaults}
            disabled={saving}
          >
            <RefreshCwIcon size={15} />
            <span>Khôi phục mặc định</span>
          </button>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || uploadingLogo}
            aria-busy={saving ? "true" : undefined}
          >
            <SaveIcon size={16} />
            <span>{saving ? "Đang lưu…" : "Lưu cấu hình"}</span>
          </button>
        </div>
      </section>
    </form>

    <TeacherInviteCodesPanel defaultSchoolName={brand.schoolName} />
    </div>
  );
}
