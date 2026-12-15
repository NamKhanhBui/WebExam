import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { LogOutIcon, MenuIcon, XIcon } from "../components/Icons";
import { useAuth } from "../context/AuthContext";
import { useBrand } from "../context/BrandContext";

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function PortalShell({
  portalName,
  portalBadge,
  portalBadgeClass = "tag-accent",
  roleTitle,
  BrandIcon,
  navItems
}) {
  const { user, logout } = useAuth();
  const { brand } = useBrand();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [railTooltip, setRailTooltip] = useState(null);
  const tooltipTimerRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();

  const clearTooltipTimer = useCallback(() => {
    if (tooltipTimerRef.current) {
      clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
  }, []);

  const showRailTooltip = useCallback(
    (label, targetEl, autoHideMs = 0) => {
      if (!label || !targetEl) return;
      clearTooltipTimer();
      const rect = targetEl.getBoundingClientRect();
      setRailTooltip({
        label,
        top: Math.round(rect.top + rect.height / 2),
        left: Math.round(rect.right + 10)
      });
      if (autoHideMs > 0) {
        tooltipTimerRef.current = setTimeout(() => {
          setRailTooltip(null);
          tooltipTimerRef.current = null;
        }, autoHideMs);
      }
    },
    [clearTooltipTimer]
  );

  const hideRailTooltip = useCallback(() => {
    clearTooltipTimer();
    setRailTooltip(null);
  }, [clearTooltipTimer]);

  useEffect(() => clearTooltipTimer, [clearTooltipTimer]);

  useEffect(() => {
    setLogoError(false);
  }, [brand.logoUrl]);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const activeItem =
    navItems.find((item) =>
      typeof item.isActiveMatch === "function"
        ? item.isActiveMatch(location.pathname)
        : item.end
        ? location.pathname === item.to
        : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)
    ) || navItems[0];

  useEffect(() => {
    document.title = `${activeItem?.label || "Màn hình chính"} : ${brand.shortName || portalName}`;
  }, [activeItem, portalName, brand.shortName]);

  const displayName = user?.full_name || user?.username || roleTitle;
  const userInitials = getInitials(displayName);
  const roleSummary = user?.class_name ? `${roleTitle} · ${user.class_name}` : roleTitle;
  const homePath = navItems[0]?.to || "/";

  const handleLogout = () => {
    logout();
    navigate("/", { replace: true });
  };

  return (
    <div className="az-shell">
      <a className="skip-link" href="#main-content">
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
            aria-controls="app-sidebar"
            aria-label="Mở trình đơn điều hướng"
          >
            <MenuIcon size={20} />
          </button>
          <span className="az-mobile-title">{activeItem?.label || portalName}</span>
        </div>
        <Link
          to={navItems[navItems.length - 1]?.to || homePath}
          className="az-avatar"
          aria-label={`Hồ sơ ${displayName}`}
        >
          {userInitials}
        </Link>
      </header>

      <div
        className={`sidebar-backdrop ${mobileNavOpen ? "is-open" : ""}`}
        onClick={() => setMobileNavOpen(false)}
        aria-hidden="true"
      />

      {/* Left Cobalt Icon Rail (Desktop) + Full Drawer (Mobile) */}
      <aside
        id="app-sidebar"
        className={`az-rail ${mobileNavOpen ? "is-open" : ""}`}
        aria-label={`Điều hướng ${portalName}`}
      >
        <div className="az-rail-head">
          <Link
            to={homePath}
            className="az-rail-logo"
            aria-label={brand.schoolName || portalName}
            onMouseEnter={(e) => showRailTooltip(brand.schoolName || portalName, e.currentTarget)}
            onMouseLeave={hideRailTooltip}
            onFocus={(e) => showRailTooltip(brand.schoolName || portalName, e.currentTarget)}
            onBlur={hideRailTooltip}
            onClick={(e) => showRailTooltip(brand.schoolName || portalName, e.currentTarget, 1500)}
          >
            {brand.logoUrl && !logoError ? (
              <img
                src={brand.logoUrl}
                alt={`Logo ${brand.shortName}`}
                style={{ width: 24, height: 24, objectFit: "contain", borderRadius: 4 }}
                onError={() => setLogoError(true)}
              />
            ) : (
              <BrandIcon size={20} />
            )}
          </Link>
          <span className="az-rail-brand-text">{brand.shortName || portalName}</span>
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

        <nav className="az-rail-nav" aria-label="Điều hướng chính">
          {navItems.map((item) => {
            const IconComponent = item.icon;
            const customActive =
              typeof item.isActiveMatch === "function"
                ? item.isActiveMatch(location.pathname)
                : null;

            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                aria-label={item.label}
                onMouseEnter={(e) => showRailTooltip(item.label, e.currentTarget)}
                onMouseLeave={hideRailTooltip}
                onFocus={(e) => showRailTooltip(item.label, e.currentTarget)}
                onBlur={hideRailTooltip}
                onClick={(e) => showRailTooltip(item.label, e.currentTarget, 1500)}
                className={({ isActive }) => {
                  const active = customActive !== null ? customActive : isActive;
                  return `az-rail-item ${active ? "is-active" : ""}`;
                }}
              >
                <IconComponent size={20} />
                <span className="az-rail-label">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="az-rail-foot">
          <button
            type="button"
            className="az-rail-item az-rail-logout"
            onClick={handleLogout}
            aria-label="Đăng xuất"
            onMouseEnter={(e) => showRailTooltip("Đăng xuất", e.currentTarget)}
            onMouseLeave={hideRailTooltip}
            onFocus={(e) => showRailTooltip("Đăng xuất", e.currentTarget)}
            onBlur={hideRailTooltip}
          >
            <LogOutIcon size={20} />
            <span className="az-rail-label">Đăng xuất</span>
          </button>
        </div>
      </aside>

      {railTooltip ? (
        <div
          className="az-rail-tooltip"
          role="tooltip"
          style={{ top: railTooltip.top, left: railTooltip.left }}
        >
          {railTooltip.label}
        </div>
      ) : null}

      {/* Rounded White Workspace Canvas */}
      <div className="az-canvas">
        <header className="az-topbar">
          <div className="az-topbar-left">
            <Link
              to={homePath}
              className="az-topbar-brand"
              aria-label={brand.schoolName || portalName}
              title={brand.schoolName || portalName}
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
                  <BrandIcon size={20} />
                )}
              </span>
              <span className="az-topbar-brand-name">{brand.shortName || portalName}</span>
            </Link>
          </div>

          <div className="az-topbar-center">
            <span className="az-topbar-title">{activeItem?.label || "Màn hình chính"}</span>
          </div>

          <div className="az-topbar-right">
            <Link
              to={navItems[navItems.length - 1]?.to || homePath}
              className="az-user-chip"
              title="Mở hồ sơ tài khoản"
            >
              <span className="az-avatar" aria-hidden="true">
                {userInitials}
              </span>
              <span className="az-user-chip-text">
                <span className="az-user-chip-head">
                  <strong className="az-user-chip-name">{displayName}</strong>
                  <span className={`tag ${portalBadgeClass} az-user-chip-badge`}>
                    {portalBadge}
                  </span>
                </span>
                <span className="az-user-chip-role">{roleSummary}</span>
              </span>
            </Link>
          </div>
        </header>

        <main id="main-content" className="az-main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
