import {
  ApiAuthError,
  hasServiceAccount,
  getAdminAccessToken,
  verifyAuthUser,
  requireRole,
  firestoreGetDoc,
  firestoreListCollection,
  firestoreCommitWrites,
  firestoreDocName
} from "./_firebaseAdmin.js";
import {
  normalizeTargetUid,
  isAdminRoleDoc,
  evaluateAdminUserDeleteGuard,
  classifyIdentityDeleteResult,
  buildUserDeletionWrites
} from "./_adminUserDeleteLogic.js";

async function deleteIdentityToolkitUser(projectId, adminToken, targetUid) {
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:delete`;
  let resp;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ localId: targetUid })
    });
  } catch (err) {
    console.error("[admin-users] Identity Toolkit network error:", err?.message || err);
    return {
      ok: false,
      status: 502,
      code: "AUTH_DELETE_NETWORK_ERROR",
      message:
        "Không kết nối được tới máy chủ xác thực Firebase Auth để xóa tài khoản. Thử lại sau ít giây."
    };
  }

  const body = await resp.json().catch(() => ({}));
  return classifyIdentityDeleteResult({ status: resp.status, body });
}

export default async function handler(req, res) {
  if (req.method !== "DELETE") {
    return res.status(405).json({ error: "Phương thức không được hỗ trợ." });
  }

  try {
    const authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["admin"],
      "Chỉ Quản trị viên mới có quyền xóa tài khoản người dùng."
    );

    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_ADMIN_NOT_CONFIGURED",
        error:
          "Chức năng xóa đồng bộ tài khoản phía máy chủ chưa được kích hoạt (thiếu FIREBASE_SERVICE_ACCOUNT_JSON)."
      });
    }

    const body =
      req.body && typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : req.body || {};
    const rawUid = req.query?.uid || body?.uid || "";
    const targetUid = normalizeTargetUid(rawUid);

    // Fast self-delete & empty UID guard before querying Firestore
    const preGuard = evaluateAdminUserDeleteGuard({
      actorUid: authUser.uid,
      targetUid,
      targetUserDoc: { exists: false, data: null },
      adminUserIds: []
    });
    if (!preGuard.ok) {
      return res.status(preGuard.status).json({
        code: preGuard.code,
        error: preGuard.message
      });
    }

    const adminToken = await getAdminAccessToken();
    const projectId = authUser.projectId;

    // 1. Read target user doc & verify last-admin guard if target is an admin
    const targetUserDoc = await firestoreGetDoc(
      projectId,
      `users/${targetUid}`,
      adminToken
    );

    let adminUserIds = [];
    if (isAdminRoleDoc(targetUserDoc)) {
      const allUsers = await firestoreListCollection(projectId, "users", adminToken);
      adminUserIds = allUsers
        .filter((u) => Array.isArray(u.data?.roles) && u.data.roles.includes("admin"))
        .map((u) => u.id);
    }

    const guard = evaluateAdminUserDeleteGuard({
      actorUid: authUser.uid,
      targetUid,
      targetUserDoc,
      adminUserIds
    });
    if (!guard.ok) {
      return res.status(guard.status).json({
        code: guard.code,
        error: guard.message
      });
    }

    // 2. Delete Firebase Authentication account (idempotent on USER_NOT_FOUND)
    const authDeleteResult = await deleteIdentityToolkitUser(
      projectId,
      adminToken,
      targetUid
    );
    if (!authDeleteResult.ok) {
      console.error(
        "[admin-users] Identity Toolkit delete failed:",
        authDeleteResult.rawMessage || authDeleteResult.code
      );
      return res.status(authDeleteResult.status).json({
        code: authDeleteResult.code,
        error: authDeleteResult.message
      });
    }

    // 3. Check username ownership and commit atomic Firestore deletions
    const usernameLower = targetUserDoc.exists
      ? String(targetUserDoc.data?.username || "").trim().toLowerCase()
      : "";
    let usernameDoc = { exists: false, data: null };
    if (usernameLower && !usernameLower.includes("/")) {
      usernameDoc = await firestoreGetDoc(
        projectId,
        `usernames/${usernameLower}`,
        adminToken
      );
    }

    const { writes, deletedUsername } = buildUserDeletionWrites({
      projectId,
      targetUid,
      targetUserDoc,
      usernameDoc,
      docNameFn: firestoreDocName
    });

    await firestoreCommitWrites(projectId, writes, adminToken);

    return res.status(200).json({
      deleted: true,
      uid: targetUid,
      authAlreadyMissing: Boolean(authDeleteResult.alreadyMissing),
      deletedUsername
    });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("[admin-users] unexpected error:", err);
    return res.status(500).json({
      error: "Không thể xóa tài khoản lúc này. Kiểm tra kết nối và thử lại."
    });
  }
}
