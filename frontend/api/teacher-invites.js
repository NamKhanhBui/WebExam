import {
  ApiAuthError,
  hasServiceAccount,
  getAdminAccessToken,
  verifyAuthUser,
  requireRole,
  firestoreGetDoc,
  firestoreListCollection,
  firestoreCommitWrites,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import {
  normalizeInviteCode,
  generateInviteCode,
  validateCustomInviteCode
} from "./_teacherInviteLogic.js";

function serializeInviteDoc(docItem) {
  const d = docItem?.data || {};
  return {
    code: docItem.id,
    school_name: String(d.school_name || "").trim(),
    active: d.active !== false,
    max_uses: Number(d.max_uses || 0),
    used_count: Number(d.used_count || 0),
    expires_at: d.expires_at || null,
    created_by: d.created_by || "",
    created_by_email: d.created_by_email || "",
    created_at: d.created_at || null,
    updated_at: d.updated_at || null
  };
}

function parseExpiresAt(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const s = String(raw).trim();
  // If YYYY-MM-DD, expire at end of that day in UTC+7 (23:59:59+07:00)
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59+07:00` : s;
  const ms = Date.parse(isoCandidate);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

export default async function handler(req, res) {
  try {
    const authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["admin"],
      "Chỉ Quản trị viên mới có quyền tạo và quản lý mã mời giáo viên."
    );

    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_ADMIN_NOT_CONFIGURED",
        error:
          "Chức năng quản lý mã mời phía máy chủ chưa được kích hoạt (thiếu FIREBASE_SERVICE_ACCOUNT_JSON)."
      });
    }

    const adminToken = await getAdminAccessToken();
    const projectId = authUser.projectId;

    // 1. LIST ALL INVITES
    if (req.method === "GET") {
      const docs = await firestoreListCollection(projectId, "teacher_invites", adminToken);
      const invites = docs
        .map(serializeInviteDoc)
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      return res.status(200).json({ invites });
    }

    const body =
      req.body && typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : req.body || {};

    // 2. CREATE NEW INVITE CODE FOR A SCHOOL
    if (req.method === "POST") {
      const schoolName = String(body.school_name || "").trim().slice(0, 120);
      if (!schoolName) {
        return res.status(400).json({ error: "Nhập tên trường áp dụng cho mã mời." });
      }

      let requestedCode = "";
      if (body.code) {
        const customCheck = validateCustomInviteCode(body.code);
        if (!customCheck.ok) {
          return res.status(400).json({ error: customCheck.message });
        }
        requestedCode = customCheck.code;
      }

      let code = requestedCode || generateInviteCode(schoolName);
      let existing = await firestoreGetDoc(projectId, `teacher_invites/${code}`, adminToken);

      if (existing.exists && requestedCode) {
        return res.status(409).json({
          error: `Mã mời "${code}" đã tồn tại. Chọn mã khác hoặc bấm tạo mã ngẫu nhiên.`
        });
      }

      // Retry auto-generation if rare collision occurs
      let attempts = 0;
      while (existing.exists && !requestedCode && attempts < 5) {
        code = generateInviteCode(schoolName);
        existing = await firestoreGetDoc(projectId, `teacher_invites/${code}`, adminToken);
        attempts++;
      }

      const maxUses = Math.max(0, Math.min(10000, Math.floor(Number(body.max_uses || 0) || 0)));
      const expiresAt = parseExpiresAt(body.expires_at);
      if (expiresAt === undefined) {
        return res.status(400).json({ error: "Ngày hết hạn không hợp lệ." });
      }

      const nowIso = new Date().toISOString();
      const docData = {
        code,
        school_name: schoolName,
        active: true,
        max_uses: maxUses,
        used_count: 0,
        expires_at: expiresAt,
        created_by: authUser.uid,
        created_by_email: authUser.email || "",
        created_at: nowIso,
        updated_at: nowIso
      };

      await firestoreCommitWrites(
        projectId,
        [
          {
            update: {
              name: firestoreDocName(projectId, `teacher_invites/${code}`),
              fields: toFirestoreFields(docData)
            },
            currentDocument: { exists: false }
          }
        ],
        adminToken
      );

      return res.status(201).json({ invite: serializeInviteDoc({ id: code, data: docData }) });
    }

    // 3. UPDATE / TOGGLE INVITE CODE
    if (req.method === "PATCH") {
      const code = normalizeInviteCode(body.code);
      if (!code) {
        return res.status(400).json({ error: "Thiếu mã mời cần cập nhật." });
      }

      const existing = await firestoreGetDoc(projectId, `teacher_invites/${code}`, adminToken);
      if (!existing.exists) {
        return res.status(404).json({ error: "Không tìm thấy mã mời cần cập nhật." });
      }

      const current = existing.data || {};
      const nextSchoolName =
        body.school_name !== undefined
          ? String(body.school_name || "").trim().slice(0, 120)
          : String(current.school_name || "");
      if (!nextSchoolName) {
        return res.status(400).json({ error: "Tên trường không được để trống." });
      }

      const nextActive =
        body.active !== undefined ? Boolean(body.active) : current.active !== false;
      const nextMaxUses =
        body.max_uses !== undefined
          ? Math.max(0, Math.min(10000, Math.floor(Number(body.max_uses || 0) || 0)))
          : Number(current.max_uses || 0);
      const nextExpiresAt =
        body.expires_at !== undefined ? parseExpiresAt(body.expires_at) : current.expires_at || null;
      if (nextExpiresAt === undefined) {
        return res.status(400).json({ error: "Ngày hết hạn không hợp lệ." });
      }

      const updatedData = {
        ...current,
        code,
        school_name: nextSchoolName,
        active: nextActive,
        max_uses: nextMaxUses,
        used_count: Number(current.used_count || 0),
        expires_at: nextExpiresAt,
        updated_at: new Date().toISOString()
      };

      await firestoreCommitWrites(
        projectId,
        [
          {
            update: {
              name: firestoreDocName(projectId, `teacher_invites/${code}`),
              fields: toFirestoreFields(updatedData)
            }
          }
        ],
        adminToken
      );

      return res.status(200).json({ invite: serializeInviteDoc({ id: code, data: updatedData }) });
    }

    // 4. DELETE INVITE CODE
    if (req.method === "DELETE") {
      const rawCode = req.query?.code || body.code;
      const code = normalizeInviteCode(rawCode);
      if (!code) {
        return res.status(400).json({ error: "Thiếu mã mời cần xóa." });
      }

      await firestoreCommitWrites(
        projectId,
        [
          {
            delete: firestoreDocName(projectId, `teacher_invites/${code}`)
          }
        ],
        adminToken
      );

      return res.status(200).json({ deleted: true, code });
    }

    return res.status(405).json({ error: "Phương thức không được hỗ trợ." });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("[teacher-invites] error:", err);
    return res.status(500).json({
      error: "Không thể xử lý yêu cầu mã mời giáo viên lúc này. Thử lại sau ít phút."
    });
  }
}
