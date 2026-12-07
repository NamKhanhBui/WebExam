import React, { useEffect, useRef } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth, getHomeRouteByRole } from "../context/AuthContext";
import { useFeedback } from "../components/Feedback";

const PORTAL_NAMES = {
  student: "Cổng Học sinh (/student)",
  teacher: "Cổng Giáo viên (/teacher)",
  admin: "Cổng Quản trị (/admin)"
};

export function ProtectedPortalRoute({ allowedRole, children }) {
  const { token, user, roles, loading } = useAuth();
  const location = useLocation();
  const { toast } = useFeedback();
  const warnedPathRef = useRef("");

  const hasAccess = Boolean(token && user && roles.includes(allowedRole));
  const redirectHome = getHomeRouteByRole(roles);

  useEffect(() => {
    if (!loading && token && user && !hasAccess) {
      if (warnedPathRef.current !== location.pathname) {
        warnedPathRef.current = location.pathname;
        toast.warning(
          `Tài khoản của bạn không có quyền truy cập ${
            PORTAL_NAMES[allowedRole] || "phân khu này"
          }. Đã chuyển về cổng tương ứng.`
        );
      }
    }
  }, [loading, token, user, hasAccess, allowedRole, location.pathname, toast]);

  if (loading) {
    return (
      <main className="auth-shell" role="status" aria-busy="true">
        <div className="surface-card auth-panel stack-sm">
          <div className="skeleton-line w-50 h-20" />
          <div className="skeleton-line w-85 h-16" />
          <p className="page-sub">Đang xác thực quyền truy cập cổng…</p>
        </div>
      </main>
    );
  }

  if (!token || !user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!hasAccess) {
    return <Navigate to={redirectHome} replace />;
  }

  return children ? children : <Outlet />;
}

export function PublicAuthRoute({ children }) {
  const { token, user, roles, loading } = useAuth();

  if (loading) {
    return (
      <main className="auth-shell" role="status" aria-busy="true">
        <div className="surface-card auth-panel stack-sm">
          <div className="skeleton-line w-50 h-20" />
          <div className="skeleton-line w-85 h-16" />
          <p className="page-sub">Đang kiểm tra phiên đăng nhập…</p>
        </div>
      </main>
    );
  }

  if (token && user) {
    return <Navigate to={getHomeRouteByRole(roles)} replace />;
  }

  return children;
}
