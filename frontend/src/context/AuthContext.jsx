import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth, isFirebaseConfigured } from "../firebase";
import { fetchUserProfile, logoutFromFirebase } from "../services/firebaseApi";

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

export function AuthProvider({ children }) {
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() => isFirebaseConfigured);

  const logout = useCallback(async () => {
    await logoutFromFirebase().catch(() => {});
    setToken("");
    setUser(null);
    setLoading(false);
  }, []);

  const completeLogin = useCallback((accessToken, userObj) => {
    setToken(accessToken || "");
    if (userObj) setUser(userObj);
    setLoading(false);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!auth?.currentUser) {
      setLoading(false);
      return null;
    }
    try {
      const idToken = await auth.currentUser.getIdToken();
      const profile = await fetchUserProfile(auth.currentUser.uid);
      setToken(idToken);
      setUser(profile);
      return profile;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setToken("");
        setUser(null);
        setLoading(false);
        return;
      }
      try {
        const [idToken, profile] = await Promise.all([
          fbUser.getIdToken(),
          fetchUserProfile(fbUser.uid)
        ]);
        setToken(idToken);
        setUser(
          profile || {
            id: fbUser.uid,
            uid: fbUser.uid,
            username: fbUser.email?.split("@")[0] || "user",
            email: fbUser.email || "",
            full_name: fbUser.displayName || "",
            class_name: "",
            roles: ["student"],
            assigned_subjects: []
          }
        );
      } catch {
        setToken("");
        setUser(null);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const roles = useMemo(() => normalizeRoles(user?.roles), [user]);

  const value = useMemo(
    () => ({
      token,
      user,
      roles,
      loading,
      isFirebaseConfigured,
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
