import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  GraduationCapIcon,
  HomeIcon,
  FileEditIcon,
  BookOpenIcon,
  FolderIcon,
  DatabaseIcon,
  ShieldIcon,
  CheckCircleIcon,
  XCircleIcon,
  RefreshCwIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MenuIcon,
  XIcon,
  UserIcon
} from "../components/Icons";
import MathText from "../components/MathText";
import { useBrand } from "../context/BrandContext";
import {
  THPT_SUBJECTS,
  SAMPLE_THPT_2018_QUESTIONS,
  sanitizeShortAnswer,
  isValidShortAnswerFormat
} from "../constants/thpt2018";

const SAMPLE_PART_I = SAMPLE_THPT_2018_QUESTIONS[0];
const SAMPLE_PART_II = SAMPLE_THPT_2018_QUESTIONS[3];
const SAMPLE_PART_III = SAMPLE_THPT_2018_QUESTIONS[6];

const TF_SCORE_TABLE = [0, 0.1, 0.25, 0.5, 1.0];

function formatViScore(score) {
  if (score === 1) return "1,0";
  return String(score).replace(".", ",");
}

function normalizeShortAnswer(val) {
  return String(val ?? "").trim().replace(".", ",");
}

function formatTodayVi() {
  try {
    const now = new Date();
    const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "long" }).format(now);
    const day = String(now.getDate()).padStart(2, "0");
    const month = String(now.getMonth() + 1).padStart(2, "0");
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${day}/${month}`;
  } catch {
    return "Hôm nay";
  }
}

const SAMPLE_PARTS_META = [
  {
    id: "part1",
    title: "Phần I · Nhiều lựa chọn",
    meta: "4 phương án A, B, C, D · 0,25 điểm / câu",
    icon: FileEditIcon,
    tone: "is-blue"
  },
  {
    id: "part2",
    title: "Phần II · Đúng / Sai 4 ý",
    meta: "Thang bậc thang 0,1 – 0,25 – 0,5 – 1,0 điểm",
    icon: CheckCircleIcon,
    tone: "is-amber"
  },
  {
    id: "part3",
    title: "Phần III · Trả lời ngắn",
    meta: "Điền đáp số tối đa 4 ô ký tự chuẩn Bộ GD&ĐT",
    icon: BookOpenIcon,
    tone: "is-teal"
  }
];

export function Landing() {
  const { brand } = useBrand();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [railExpanded, setRailExpanded] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [activeTab, setActiveTab] = useState("part1");

  // Part I state
  const [mcSelected, setMcSelected] = useState("");
  const [mcGraded, setMcGraded] = useState(false);

  // Part II state
  const [tfAnswers, setTfAnswers] = useState({});
  const [tfGraded, setTfGraded] = useState(false);

  // Part III state
  const [saValue, setSaValue] = useState("");
  const [saGraded, setSaGraded] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [brand.logoUrl]);

  useEffect(() => {
    document.title = `${brand.schoolName} : Phòng luyện đề chuẩn GDPT 2018`;
  }, [brand.schoolName]);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const mcCorrectOpt = SAMPLE_PART_I.options.find((o) => o.is_correct);
  const mcIsCorrect = mcGraded && mcSelected === mcCorrectOpt?.code;

  const tfAnsweredCount = Object.keys(tfAnswers).length;
  const tfCorrectCount = SAMPLE_PART_II.options.reduce((acc, opt) => {
    return acc + (tfAnswers[opt.code] === opt.is_correct ? 1 : 0);
  }, 0);
  const tfScore = TF_SCORE_TABLE[tfCorrectCount] ?? 0;

  const saInvalid = Boolean(saValue) && !isValidShortAnswerFormat(saValue);
  const saIsCorrect =
    saGraded &&
    normalizeShortAnswer(saValue) === normalizeShortAnswer(SAMPLE_PART_III.short_answer);
  const saChars = String(saValue || "").split("");

  const canGradeCurrent =
    activeTab === "part1"
      ? Boolean(mcSelected) && !mcGraded
      : activeTab === "part2"
      ? tfAnsweredCount > 0 && !tfGraded
      : Boolean(saValue) && !saInvalid && !saGraded;

  const canResetCurrent =
    activeTab === "part1"
      ? Boolean(mcSelected) || mcGraded
      : activeTab === "part2"
      ? tfAnsweredCount > 0 || tfGraded
      : Boolean(saValue) || saGraded;

  function handleToggleTf(code, val) {
    if (tfGraded) setTfGraded(false);
    setTfAnswers((prev) => {
      const next = { ...prev };
      if (next[code] === val) delete next[code];
      else next[code] = val;
      return next;
    });
  }

  function handleGradeCurrent() {
    if (activeTab === "part1" && mcSelected) {
      setMcGraded(true);
    } else if (activeTab === "part2" && tfAnsweredCount > 0) {
      setTfGraded(true);
    } else if (activeTab === "part3" && saValue && !saInvalid) {
      setSaGraded(true);
    }
  }

  function handleResetCurrent() {
    if (activeTab === "part1") {
      setMcSelected("");
      setMcGraded(false);
    } else if (activeTab === "part2") {
      setTfAnswers({});
      setTfGraded(false);
    } else {
      setSaValue("");
      setSaGraded(false);
    }
  }

  return (
    <div className={`az-shell ${railExpanded ? "is-rail-expanded" : ""}`}>
      <a href="#main-content" className="skip-link">
        Chuyển đến nội dung chính
      </a>

      {/* Mobile top bar */}
      <header className="az-mobile-bar">
        <div className="az-mobile-bar-left">
          <button
            type="button"
            className="az-mobile-menu-btn"
            onClick={() => setMobileNavOpen(true)}
            aria-expanded={mobileNavOpen}
            aria-controls="guest-sidebar"
            aria-label="Mở trình đơn điều hướng"
          >
            <MenuIcon size={20} />
          </button>
          <span className="az-mobile-title">{brand.shortName}</span>
        </div>
        <Link to="/login" className="btn btn-primary btn-sm">
          Đăng nhập
        </Link>
      </header>

      <div
        className={`sidebar-backdrop ${mobileNavOpen ? "is-open" : ""}`}
        onClick={() => setMobileNavOpen(false)}
        aria-hidden="true"
      />

      {/* Left Cobalt Icon Rail (unified with logged-in PortalShell) */}
      <aside
        id="guest-sidebar"
        className={`az-rail ${mobileNavOpen ? "is-open" : ""}`}
        aria-label="Điều hướng trang chủ"
      >
        <div className="az-rail-head">
          <Link
            to="/"
            className="az-rail-logo"
            title={brand.schoolName}
            aria-label={brand.schoolName}
          >
            {brand.logoUrl && !logoError ? (
              <img
                src={brand.logoUrl}
                alt={`Logo ${brand.shortName}`}
                style={{ width: 24, height: 24, objectFit: "contain", borderRadius: 4 }}
                onError={() => setLogoError(true)}
              />
            ) : (
              <GraduationCapIcon size={20} />
            )}
          </Link>
          <span className="az-rail-brand-text">{brand.shortName}</span>
          {mobileNavOpen ? (
            <button
              type="button"
              className="az-rail-close"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Đóng trình đơn"
            >
              <XIcon size={18} />
            </button>
          ) : null}
        </div>

        <div className="az-rail-toggle-row">
          <button
            type="button"
            className="az-rail-toggle"
            onClick={() => setRailExpanded((prev) => !prev)}
            aria-expanded={railExpanded}
            aria-label={railExpanded ? "Thu gọn menu điều hướng" : "Mở rộng menu điều hướng"}
          >
            {railExpanded ? <ChevronLeftIcon size={20} /> : <MenuIcon size={20} />}
            <span className="az-rail-label">Thu gọn</span>
          </button>
        </div>

        <nav className="az-rail-nav" aria-label="Điều hướng nhanh">
          <div className="az-rail-nav-list">
            <a
              href="#main-content"
              className="az-rail-item is-active"
              aria-label="Màn hình chính"
              onClick={() => setMobileNavOpen(false)}
            >
              <HomeIcon size={20} />
              <span className="az-rail-label">Màn hình chính</span>
            </a>
            <a
              href="#lam-thu-cau-mau"
              className="az-rail-item"
              aria-label="Làm thử câu mẫu"
              onClick={() => setMobileNavOpen(false)}
            >
              <FileEditIcon size={20} />
              <span className="az-rail-label">Làm thử câu mẫu</span>
            </a>
            <a
              href="#cau-truc-2018"
              className="az-rail-item"
              aria-label="Cấu trúc đề 2018"
              onClick={() => setMobileNavOpen(false)}
            >
              <BookOpenIcon size={20} />
              <span className="az-rail-label">Cấu trúc đề 2018</span>
            </a>
            <a
              href="#phan-khu-vai-tro"
              className="az-rail-item"
              aria-label="Dành cho giáo viên"
              onClick={() => setMobileNavOpen(false)}
            >
              <FolderIcon size={20} />
              <span className="az-rail-label">Dành cho giáo viên</span>
            </a>
          </div>
        </nav>

        <div className="az-rail-foot">
          <Link
            to="/login"
            className="az-rail-item"
            aria-label="Đăng nhập hệ thống"
          >
            <UserIcon size={20} />
            <span className="az-rail-label">Đăng nhập</span>
          </Link>
        </div>
      </aside>

      {/* Rounded White Workspace Canvas */}
      <div className="az-canvas">
        <header className="az-topbar">
          <div className="az-topbar-left">
            <Link
              to="/"
              className="az-topbar-brand"
              title={brand.schoolName}
              aria-label={brand.schoolName}
            >
              <span
                className={`az-topbar-logo ${brand.logoUrl && !logoError ? "is-custom" : ""}`}
                aria-hidden="true"
              >
                {brand.logoUrl && !logoError ? (
                  <img
                    src={brand.logoUrl}
                    alt=""
                    className="az-topbar-logo-img"
                    onError={() => setLogoError(true)}
                  />
                ) : (
                  <GraduationCapIcon size={20} />
                )}
              </span>
              <span className="az-topbar-brand-name">{brand.shortName}</span>
            </Link>
            <span className="tag tag-accent">
              {brand.academicYear ? `Năm học ${brand.academicYear}` : "Chuẩn GDPT 2018"}
            </span>
          </div>

          <div className="az-topbar-center">
            <span className="az-topbar-title">{brand.schoolName}</span>
          </div>

          <div className="az-topbar-right">
            {brand.allowSelfRegister ? (
              <Link to="/register" className="btn btn-secondary btn-sm">
                Tạo tài khoản
              </Link>
            ) : null}
            <Link to="/login" className="btn btn-primary btn-sm">
              Đăng nhập hệ thống
            </Link>
          </div>
        </header>

        <main id="main-content" className="az-main stack-lg" tabIndex={-1}>
          {/* Greeting Header (Image 1 style) */}
          <section className="az-greeting" aria-labelledby="hero-heading">
            <h1 id="hero-heading" className="az-greeting-title">
              Phòng luyện đề THPT chuẩn cấu trúc 3 phần
            </h1>
            <p className="az-greeting-sub">
              {formatTodayVi()} · Hỗ trợ Khối 10, 11, 12 (Học kỳ 1 & Học kỳ 2) · Lưu nháp tự động mỗi{" "}
              <span className="num">30</span> giây
            </p>
          </section>

          {/* 3-Column Bento Grid (Image 1 layout) */}
          <section
            id="lam-thu-cau-mau"
            className="az-bento-3"
            aria-label="Không gian làm thử và truy cập nhanh"
          >
            {/* Card 1: 3 dạng câu hỏi chuẩn GDPT 2018 (clickable switcher) */}
            <div className="az-card stack-md">
              <div className="az-card-head">
                <div className="row-wrap">
                  <h2>Cấu trúc 3 phần</h2>
                  <span className="az-count-pill num">3</span>
                </div>
                <a href="#cau-truc-2018" className="az-link-more">
                  <span>Xem quy chuẩn</span>
                  <ChevronRightIcon size={15} />
                </a>
              </div>

              <div className="az-task-list">
                {SAMPLE_PARTS_META.map((part) => {
                  const Icon = part.icon;
                  const isActive = activeTab === part.id;
                  return (
                    <div
                      key={part.id}
                      className={`az-task-row ${isActive ? "is-selected" : ""}`}
                    >
                      <span className={`az-task-icon ${part.tone}`} aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <div className="az-task-body">
                        <strong className="az-task-title">{part.title}</strong>
                        <span className="az-task-meta">{part.meta}</span>
                      </div>
                      <button
                        type="button"
                        className={`az-pill-btn ${isActive ? "is-active" : ""}`}
                        onClick={() => setActiveTab(part.id)}
                      >
                        {isActive ? "Đang mở" : "Làm thử"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="az-card-foot-note">
                Chọn từng phần để thao tác trực tiếp trên Phiếu trả lời mẫu bên cạnh mà không cần
                đăng nhập.
              </div>
            </div>

            {/* Card 2: Interactive Mini Answer Sheet */}
            <div className="az-card stack-md">
              <div className="az-card-head">
                <h2>Phiếu trả lời mẫu</h2>
                <span className="tag tag-accent">Làm thử trực tiếp</span>
              </div>

              <div
                className="segmented landing-demo-tabs"
                role="tablist"
                aria-label="Chọn phần câu hỏi mẫu"
              >
                <button
                  type="button"
                  role="tab"
                  id="tab-part1"
                  aria-selected={activeTab === "part1"}
                  aria-controls="panel-part1"
                  className={`seg-btn ${activeTab === "part1" ? "is-active" : ""}`}
                  onClick={() => setActiveTab("part1")}
                >
                  Phần I
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-part2"
                  aria-selected={activeTab === "part2"}
                  aria-controls="panel-part2"
                  className={`seg-btn ${activeTab === "part2" ? "is-active" : ""}`}
                  onClick={() => setActiveTab("part2")}
                >
                  Phần II
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-part3"
                  aria-selected={activeTab === "part3"}
                  aria-controls="panel-part3"
                  className={`seg-btn ${activeTab === "part3" ? "is-active" : ""}`}
                  onClick={() => setActiveTab("part3")}
                >
                  Phần III
                </button>
              </div>

              {activeTab === "part1" ? (
                <div
                  id="panel-part1"
                  role="tabpanel"
                  aria-labelledby="tab-part1"
                  className="stack-sm"
                >
                  <p className="landing-demo-question">
                    <MathText text={SAMPLE_PART_I.text} />
                  </p>
                  <div
                    className="option-stack"
                    role="radiogroup"
                    aria-label="Chọn một phương án cho câu mẫu Phần I"
                  >
                    {SAMPLE_PART_I.options.map((opt) => {
                      const isChecked = mcSelected === opt.code;
                      const reviewClass = mcGraded
                        ? opt.is_correct
                          ? "option-review is-correct"
                          : isChecked
                          ? "option-review is-wrong"
                          : "option-review"
                        : "";
                      return (
                        <label
                          key={opt.code}
                          className={`option-row ${isChecked ? "is-selected" : ""} ${reviewClass}`.trim()}
                        >
                          <input
                            type="radio"
                            className="option-radio-native"
                            name="landing-demo-part1"
                            checked={isChecked}
                            onChange={() => {
                              setMcSelected(opt.code);
                              if (mcGraded) setMcGraded(false);
                            }}
                          />
                          <span className="option-keycap" aria-hidden="true">
                            {opt.code}
                          </span>
                          <span className="option-text">
                            <MathText text={opt.text} />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {mcGraded ? (
                    <div
                      className={`landing-demo-result ${mcIsCorrect ? "is-correct" : "is-wrong"}`}
                      role="status"
                      aria-live="polite"
                    >
                      {mcIsCorrect ? <CheckCircleIcon size={18} /> : <XCircleIcon size={18} />}
                      <div>
                        <strong>
                          {mcIsCorrect
                            ? "Đáp án chính xác — Đạt 0,25 / 0,25 điểm."
                            : `Chưa chính xác — Đáp án đúng là ${mcCorrectOpt?.code} (0 / 0,25 điểm).`}
                        </strong>
                        <p>
                          Điều kiện: <MathText text="$2x - 4 \ge 0$" /> và{" "}
                          <MathText text="$x - 3 \ne 0$" />.
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === "part2" ? (
                <div
                  id="panel-part2"
                  role="tabpanel"
                  aria-labelledby="tab-part2"
                  className="stack-sm"
                >
                  <p className="landing-demo-question">
                    <MathText text={SAMPLE_PART_II.text} />
                  </p>
                  <div
                    className="tf-list"
                    role="group"
                    aria-label="Chọn Đúng hoặc Sai cho từng mệnh đề mẫu"
                  >
                    {SAMPLE_PART_II.options.map((opt) => {
                      const cur = tfAnswers[opt.code];
                      const isRight = tfGraded && cur === opt.is_correct;
                      const isWrong = tfGraded && cur !== opt.is_correct;
                      return (
                        <div
                          key={opt.code}
                          className={`tf-row ${
                            isRight
                              ? "landing-tf-correct"
                              : isWrong
                              ? "landing-tf-wrong"
                              : ""
                          }`.trim()}
                        >
                          <div className="tf-statement">
                            <span className="option-keycap" aria-hidden="true">
                              {opt.code}
                            </span>
                            <div className="stack-xs">
                              <span className="option-text">
                                <MathText text={opt.text} />
                              </span>
                              {tfGraded ? (
                                <span className="landing-tf-key">
                                  Đáp án chuẩn: {opt.is_correct ? "Đúng" : "Sai"}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <div className="tf-controls">
                            <button
                              type="button"
                              className={`tf-choice ${cur === true ? "is-true-selected" : ""}`}
                              aria-pressed={cur === true}
                              aria-label={`Ý ${opt.code}: Đúng`}
                              onClick={() => handleToggleTf(opt.code, true)}
                            >
                              Đúng
                            </button>
                            <button
                              type="button"
                              className={`tf-choice ${cur === false ? "is-false-selected" : ""}`}
                              aria-pressed={cur === false}
                              aria-label={`Ý ${opt.code}: Sai`}
                              onClick={() => handleToggleTf(opt.code, false)}
                            >
                              Sai
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {tfGraded ? (
                    <div
                      className={`landing-demo-result ${
                        tfCorrectCount === 4
                          ? "is-correct"
                          : tfCorrectCount > 0
                          ? "is-partial"
                          : "is-wrong"
                      }`}
                      role="status"
                      aria-live="polite"
                    >
                      {tfCorrectCount > 0 ? (
                        <CheckCircleIcon size={18} />
                      ) : (
                        <XCircleIcon size={18} />
                      )}
                      <div>
                        <strong className="num">
                          Đúng {tfCorrectCount}/4 ý — Đạt {formatViScore(tfScore)} / 1,0 điểm.
                        </strong>
                        <p>Thang bậc thang: 0,1 · 0,25 · 0,5 · 1,0 điểm.</p>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === "part3" ? (
                <div
                  id="panel-part3"
                  role="tabpanel"
                  aria-labelledby="tab-part3"
                  className="stack-sm"
                >
                  <p className="landing-demo-question">
                    <MathText text={SAMPLE_PART_III.text} />
                  </p>
                  <div className="sa-sheet">
                    <div className="sa-boxes" aria-hidden="true">
                      {[0, 1, 2, 3].map((idx) => (
                        <span
                          key={idx}
                          className={`sa-cell ${saChars[idx] ? "is-filled" : ""}`}
                        >
                          {saChars[idx] || ""}
                        </span>
                      ))}
                    </div>
                    <div className="sa-input-wrap">
                      <label className="field-label" htmlFor="landing-demo-sa">
                        Đáp số (tối đa 4 ký tự)
                      </label>
                      <input
                        id="landing-demo-sa"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="field-input num"
                        placeholder="-2,5"
                        value={saValue}
                        onChange={(e) => {
                          setSaValue(sanitizeShortAnswer(e.target.value));
                          if (saGraded) setSaGraded(false);
                        }}
                        aria-invalid={saInvalid ? "true" : undefined}
                        aria-describedby="landing-demo-sa-help"
                      />
                      <span id="landing-demo-sa-help" className="field-help">
                        {saInvalid
                          ? "Đáp số chưa hoàn chỉnh: nhập thêm chữ số."
                          : "Chữ số, dấu âm (-) ở đầu và dấu phẩy (,)."}
                      </span>
                    </div>
                  </div>
                  {saGraded ? (
                    <div
                      className={`landing-demo-result ${saIsCorrect ? "is-correct" : "is-wrong"}`}
                      role="status"
                      aria-live="polite"
                    >
                      {saIsCorrect ? <CheckCircleIcon size={18} /> : <XCircleIcon size={18} />}
                      <div>
                        <strong className="num">
                          {saIsCorrect
                            ? "Đáp số chính xác — Đạt 0,5 / 0,5 điểm."
                            : `Chưa chính xác — Đáp số đúng là ${SAMPLE_PART_III.short_answer} (0 / 0,5 điểm).`}
                        </strong>
                        <p>
                          <MathText text="$2x + 5 = 0 \Rightarrow x = -2,5$" />.
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="landing-demo-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleGradeCurrent}
                  disabled={!canGradeCurrent}
                >
                  Chấm thử đáp án
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleResetCurrent}
                  disabled={!canResetCurrent}
                >
                  <RefreshCwIcon size={15} />
                  <span>Làm lại câu mẫu</span>
                </button>
              </div>
            </div>

            {/* Card 3 (Right Stack): Dark Cobalt CTA Banner + Compact Register Card */}
            <div className="az-bento-side stack-md">
              <div className="az-feature-banner">
                <span className="az-feature-kicker">Phòng luyện đề THPT</span>
                <h2 className="az-feature-title">Vào làm đề chính thức theo khối lớp</h2>
                <p className="az-feature-desc">
                  Tự động nhận diện Cổng Học sinh hoặc Cổng Giáo viên sau khi đăng nhập.
                </p>
                <Link to="/login" className="az-banner-btn">
                  Vào phòng luyện đề
                </Link>
              </div>

              {brand.allowSelfRegister ? (
                <Link to="/register" className="az-compact-card">
                  <span className="az-task-icon is-amber" aria-hidden="true">
                    <UserIcon size={18} />
                  </span>
                  <div className="az-task-body">
                    <strong className="az-task-title">Tạo tài khoản học sinh</strong>
                    <span className="az-task-meta">
                      Đăng ký nhanh để luyện đề và theo dõi bảng điểm theo lớp
                    </span>
                  </div>
                  <ChevronRightIcon size={18} className="az-chevron" />
                </Link>
              ) : null}
            </div>
          </section>

          {/* Module Tiles (Image 2 style) — Roles & System Capabilities */}
          <section
            id="phan-khu-vai-tro"
            className="stack-md"
            aria-labelledby="roles-heading"
          >
            <h2 id="roles-heading" className="az-group-title">
              Phân khu làm việc theo vai trò
            </h2>

            <div className="az-tile-grid">
              <Link to={brand.allowSelfRegister ? "/register" : "/login"} className="az-tile">
                <span className="az-tile-icon" aria-hidden="true">
                  <GraduationCapIcon size={22} />
                </span>
                <strong className="az-tile-title">Cổng Học sinh</strong>
                <span className="az-tile-sub">
                  Lọc đề theo khối 10–12, đánh dấu câu xem lại, xem lời giải từng ý
                </span>
              </Link>

              <Link to="/login" className="az-tile">
                <span className="az-tile-icon" aria-hidden="true">
                  <FolderIcon size={22} />
                </span>
                <strong className="az-tile-title">Kho đề bộ môn</strong>
                <span className="az-tile-sub">
                  Tải đề từ Word (.docx) hoặc PDF, dán ảnh bằng Ctrl + V, xuất Excel
                </span>
              </Link>

              <Link to="/login" className="az-tile">
                <span className="az-tile-icon" aria-hidden="true">
                  <DatabaseIcon size={22} />
                </span>
                <strong className="az-tile-title">Ngân hàng câu hỏi</strong>
                <span className="az-tile-sub">
                  Quản lý câu hỏi 3 phần, công thức KaTeX và Đoạn văn đọc hiểu
                </span>
              </Link>

              <Link to="/login" className="az-tile">
                <span className="az-tile-icon" aria-hidden="true">
                  <ShieldIcon size={22} />
                </span>
                <strong className="az-tile-title">Giám sát chống gian lận</strong>
                <span className="az-tile-sub">
                  Toàn màn hình, ghi nhận rời tab và tự động thu bài khi vượt giới hạn
                </span>
              </Link>
            </div>
          </section>

          {/* Bottom Wide Card: GDPT 2018 Specifications & Subjects */}
          <section
            id="cau-truc-2018"
            className="az-card stack-md"
            aria-labelledby="structure-heading"
          >
            <div className="az-card-head">
              <h2 id="structure-heading">Quy chuẩn đề thi Chương trình GDPT 2018</h2>
              <div className="row-wrap">
                <Link to="/login" className="az-link-more">
                  <span>Đăng nhập hệ thống</span>
                  <ChevronRightIcon size={15} />
                </Link>
              </div>
            </div>

            <div className="stat-strip" aria-label="Thông số cấu trúc đề thi">
              <div className="stat-cell">
                <span className="stat-label">Phần I · 4 lựa chọn</span>
                <strong className="stat-value num">0,25 điểm</strong>
                <span className="stat-note">Mỗi câu chọn một phương án A, B, C hoặc D</span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">Phần II · Đúng / Sai</span>
                <strong className="stat-value num">0,1 – 1,0</strong>
                <span className="stat-note">Bậc thang 4 mức: 0,1; 0,25; 0,5; 1,0 điểm</span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">Phần III · Trả lời ngắn</span>
                <strong className="stat-value num">4 ô ký tự</strong>
                <span className="stat-note">Chữ số, dấu âm (-) ở đầu và dấu phẩy (,)</span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">Lưu nháp tự động</span>
                <strong className="stat-value num">30 giây</strong>
                <span className="stat-note">Giữ bài làm và đồng hồ khi tải lại trang</span>
              </div>
            </div>

            <div className="landing-footer-subjects">
              <span className="landing-footer-label">Môn học THPT hỗ trợ</span>
              <ul className="landing-subject-list">
                {THPT_SUBJECTS.map((subject) => (
                  <li key={subject} className="tag">
                    {subject}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default Landing;
