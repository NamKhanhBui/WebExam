import React, { useState, useEffect } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { LogOutIcon, MenuIcon, XIcon } from "../components/Icons";
import { useAuth } from "../context/AuthContext";

export function PortalShell({
  portalName,
  portalBadge,
  portalBadgeClass = "tag-accent",
  roleTitle,
  BrandIcon,
  navItems
}) {
  const { user, logout } = useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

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
    document.title = `${activeItem?.label || "Tổng quan"} : ${portalName}`;
  }, [activeItem, portalName]);

  const displayName = user?.full_name || user?.username || roleTitle;
  const userInitial = displayName.trim().charAt(0).toUpperCase();
  const roleSummary = user?.class_name ? `${roleTitle} (${user.class_name})` : roleTitle;

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Chuyển đến nội dung chính
      </a>

      <header className="app-topbar">
        <div className="row-wrap">
          <button
            type="button"
            className="btn-icon"
            onClick={() => setMobileNavOpen(true)}
            aria-expanded={mobileNavOpen}
            aria-controls="app-sidebar"
            aria-label="Mở trình đơn điều hướng"
          >
            <MenuIcon size={20} />
          </button>
          <span className="brand-text">{activeItem?.label || portalName}</span>
          <span className={`tag ${portalBadgeClass}`}>{portalBadge}</span>
        </div>
        <span className="user-Initial" aria-hidden="true">
          {userInitial}
        </span>
      </header>

      <div
        className={`sidebar-backdrop ${mobileNavOpen ? "is-open" : ""}`}
        onClick={() => setMobileNavOpen(false)}
        aria-hidden="true"
      />

      <aside
        id="app-sidebar"
        className={`app-sidebar ${mobileNavOpen ? "is-open" : ""}`}
        aria-label={`Điều hướng ${portalName}`}
      >
        <div className="sidebar-brand">
          <span className="brand-mark">
            <BrandIcon size={18} />
          </span>
          <div className="sidebar-brand-copy">
            <span className="brand-text">{portalName}</span>
            <span className={`tag ${portalBadgeClass}`}>{portalBadge}</span>
          </div>
          {mobileNavOpen ? (
            <button
              type="button"
              className="btn-icon mt-auto"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Đóng trình đơn"
            >
              <XIcon size={18} />
            </button>
          ) : null}
        </div>

        <div className="sidebar-user">
          <span className="user-Initial" aria-hidden="true">
            {userInitial}
          </span>
          <div className="user-meta">
            <div className="user-name" title={displayName}>
              {displayName}
            </div>
            <div className="user-role">{roleSummary}</div>
          </div>
        </div>

        <nav className="sidebar-nav">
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
                className={({ isActive }) => {
                  const active = customActive !== null ? customActive : isActive;
                  return `nav-item ${active ? "is-active" : ""}`;
                }}
              >
                <IconComponent size={18} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-danger btn-block"
            onClick={handleLogout}
          >
            <LogOutIcon size={16} />
            <span>Đăng xuất</span>
          </button>
        </div>
      </aside>

      <main id="main-content" className="app-main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
