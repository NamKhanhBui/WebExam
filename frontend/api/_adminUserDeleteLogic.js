export function normalizeTargetUid(rawUid) {
  const uid = String(rawUid || "").trim();
  if (!uid || uid.length > 128 || uid.includes("/")) return "";
  return uid;
}

export function isAdminRoleDoc(userDoc) {
  return Boolean(
    userDoc?.exists &&
      Array.isArray(userDoc.data?.roles) &&
      userDoc.data.roles.includes("admin")
  );
}

/**
 * Evaluates safety guards before deleting a user account:
 * - Valid targetUid
 * - Admin cannot self-delete
 * - Cannot delete the last remaining admin in the system
 */
export function evaluateAdminUserDeleteGuard({
  actorUid,
  targetUid,
  targetUserDoc,
  adminUserIds = []
}) {
  const cleanTargetUid = normalizeTargetUid(targetUid);
  if (!cleanTargetUid) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_UID",
      message: "Thiếu mã định danh tài khoản cần xóa."
    };
  }

  if (cleanTargetUid === String(actorUid || "").trim()) {
    return {
      ok: false,
      status: 400,
      code: "CANNOT_DELETE_SELF",
      message: "Không thể tự xóa tài khoản Quản trị viên đang đăng nhập."
    };
  }

  if (isAdminRoleDoc(targetUserDoc)) {
    const otherAdmins = (Array.isArray(adminUserIds) ? adminUserIds : []).filter(
      (id) => typeof id === "string" && id.trim() && id.trim() !== cleanTargetUid
    );
    if (otherAdmins.length === 0) {
      return {
        ok: false,
        status: 409,
        code: "CANNOT_DELETE_LAST_ADMIN",
        message: "Không thể xóa Quản trị viên cuối cùng của hệ thống."
      };
    }
  }

  return { ok: true, targetUid: cleanTargetUid };
}

/**
 * Classifies Identity Toolkit `accounts:delete` response.
 * Treats `USER_NOT_FOUND` as idempotent success so orphaned Firestore records can still be cleaned up.
 */
export function classifyIdentityDeleteResult({ status, body }) {
  if (status >= 200 && status < 300) {
    return { ok: true, alreadyMissing: false };
  }

  const rawMessage = String(body?.error?.message || body?.message || "").trim();
  if (rawMessage.toUpperCase().includes("USER_NOT_FOUND")) {
    return { ok: true, alreadyMissing: true };
  }

  return {
    ok: false,
    status: 502,
    code: "AUTH_DELETE_FAILED",
    rawMessage: rawMessage || `HTTP_${status || 0}`,
    message:
      "Không thể xóa tài khoản trên máy chủ xác thực Firebase Auth. Dữ liệu hồ sơ vẫn được giữ nguyên để tránh lệch trạng thái."
  };
}

/**
 * Builds atomic Firestore delete writes for `users/{targetUid}` and optionally
 * `usernames/{usernameLower}` only if that username mapping belongs to `targetUid`.
 */
export function buildUserDeletionWrites({
  projectId,
  targetUid,
  targetUserDoc,
  usernameDoc,
  docNameFn
}) {
  const writes = [
    {
      delete: docNameFn(projectId, `users/${targetUid}`)
    }
  ];

  const usernameLower = targetUserDoc?.exists
    ? String(targetUserDoc.data?.username || "").trim().toLowerCase()
    : "";

  let deletedUsername = null;
  if (
    usernameLower &&
    !usernameLower.includes("/") &&
    usernameDoc?.exists &&
    String(usernameDoc.data?.uid || "").trim() === targetUid
  ) {
    writes.push({
      delete: docNameFn(projectId, `usernames/${usernameLower}`)
    });
    deletedUsername = usernameLower;
  }

  return { writes, deletedUsername };
}
