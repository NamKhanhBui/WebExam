import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import axios from "axios";
import { API } from "../config";

const AuthContext = createContext(null);

export function normalizeRoles(rawRoles) {
  if (!Array.isArray(rawRoles)) return [];
  return rawRoles.map((r) => String(r || "").toLowerCase()).filter(Boolean);
}

export function getHomeRouteByRole(rawRoles) {
  const roles = normalizeRoles(rawRoles);
  if (roles.includes("admin")) return "/admin";
  if (roles.includes("teacher")) return "/teacher";
  return "/student";
}

export function isPathAllowedForRoles(pathname, rawRoles) {
  const roles = normalizeRoles(rawRoles);
  const p = String(pathname || "");
  if (p === "/admin" || p.startsWith("/admin/")) return roles.includes("admin");
  if (p === "/teacher" || p.startsWith("/teacher/")) return roles.includes("teacher");
  if (p === "/student" || p.startsWith("/student/")) return roles.includes("student");
  return false;
}

function readCachedUser() {
  try {
    const parsed = JSON.parse(localStorage.getItem("user") || "null");
    if (parsed && (parsed.id || parsed.username)) return parsed;
  } catch {
    // ignore invalid cache
  }
  return null;
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("token") || "");
  const [user, setUser] = useState(() => (localStorage.getItem("token") ? readCachedUser() : null));
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem("token")));

  const logout = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setToken("");
    setUser(null);
    setLoading(false);
  }, []);

  const completeLogin = useCallback((accessToken, userObj) => {
    localStorage.setItem("token", accessToken);
    if (userObj) {
      localStorage.setItem("user", JSON.stringify(userObj));
      setUser(userObj);
    }
    setToken(accessToken);
    setLoading(!userObj);
  }, []);

  const refreshProfile = useCallback(async () => {
    const activeToken = localStorage.getItem("token") || token;
    if (!activeToken) {
      setLoading(false);
      return null;
    }
    try {
      const r = await axios.get(`${API}/auth/me`, {
        headers: { Authorization: "Bearer " + activeToken }
      });
      setUser(r.data);
      localStorage.setItem("user", JSON.stringify(r.data));
      return r.data;
    } catch {
      logout();
      return null;
    } finally {
      setLoading(false);
    }
  }, [token, logout]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    refreshProfile();
  }, [token, refreshProfile]);

  const roles = useMemo(() => normalizeRoles(user?.roles), [user]);

  const value = useMemo(
    () => ({
      token,
      user,
      roles,
      loading,
      isAuthenticated: Boolean(token && user),
      completeLogin,
      logout,
      refreshProfile
    }),
    [token, user, roles, loading, completeLogin, logout, refreshProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
