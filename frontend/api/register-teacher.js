import {
  hasServiceAccount,
  getAdminAccessToken,
  getFirebaseProjectId,
  firestoreGetDoc,
  firestoreCommitWrites,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import {
  validateInviteCodeRecord,
  validateTeacherRegistrationPayload
} from "./_teacherInviteLogic.js";

async function createIdentityToolkitAccount(projectId, adminToken, { email, password, displayName }) {
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email,
      password,
      displayName: displayName || undefined,
      emailVerified: false,
      disabled: false
    })
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.localId) {
    const rawMsg = data?.error?.message || `HTTP_${resp.status}`;
    const err = new Error(rawMsg);
    err.code = rawMsg;
    throw err;
  }
  return data.localId;
}

async function deleteIdentityToolkitAccount(projectId, adminToken, localId) {
  try {
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:delete`;
    await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ localId })
    });
  } catch (err) {
    console.error("[register-teacher] rollback Auth user failed:", err?.message || err);
  }
}

function mapIdentityErrorMessage(code) {
  const upper = String(code || "").toUpperCase();
  if (upper.includes("EMAIL_EXISTS")) {
    return "Email này đã được đăng ký trong hệ thống. Sử dụng email khác hoặc đăng nhập.";
  }
  if (upper.includes("INVALID_EMAIL")) {
    return "Định dạng email không hợp lệ.";
  }
  if (upper.includes("WEAK_PASSWORD")) {
    return "Mật khẩu phải có tối thiểu 6 ký tự.";
  }
  return "Không tạo được tài khoản trên máy chủ xác thực. Thử lại sau.";
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức không được hỗ trợ." });
  }

  try {
    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_ADMIN_NOT_CONFIGURED",
        error:
          "Chức năng đăng ký Giáo viên bằng mã mời chưa được cấu hình trên máy chủ. Liên hệ Quản trị viên."
      });
    }

    const body =
      req.body && typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : req.body || {};

    const validation = validateTeacherRegistrationPayload(body);
    if (!validation.ok) {
      return res.status(400).json({ error: validation.message });
    }

    const { full_name, subject, username, usernameLower, email, password, invite_code } =
      validation.data;

    const projectId = getFirebaseProjectId();
    const adminToken = await getAdminAccessToken();

    // 1. Validate invite code in Firestore `teacher_invites/{code}`
    const inviteSnap = await firestoreGetDoc(
      projectId,
      `teacher_invites/${invite_code}`,
      adminToken
    );
    const inviteCheck = validateInviteCodeRecord(inviteSnap.exists ? inviteSnap.data : null);
    if (!inviteCheck.ok) {
      return res.status(403).json({
        code: inviteCheck.code,
        error: inviteCheck.message
      });
    }

    // 2. Ensure username is not already taken
    const usernameSnap = await firestoreGetDoc(
      projectId,
      `usernames/${usernameLower}`,
      adminToken
    );
    if (usernameSnap.exists) {
      return res.status(409).json({
        error: "Tên đăng nhập đã tồn tại. Chọn tên đăng nhập khác."
      });
    }

    // 3. Create Firebase Auth account
    let uid;
    try {
      uid = await createIdentityToolkitAccount(projectId, adminToken, {
        email,
        password,
        displayName: full_name
      });
    } catch (authErr) {
      return res.status(400).json({
        error: mapIdentityErrorMessage(authErr?.code || authErr?.message)
      });
    }

    // 4. Commit user profile, username index, and increment invite usage atomically
    const schoolName = String(inviteSnap.data?.school_name || "").trim();
    const classNameDisplay = (schoolName || subject).slice(0, 60);
    const nowIso = new Date().toISOString();

    const userDocData = {
      id: uid,
      uid,
      username,
      email,
      full_name,
      class_name: classNameDisplay,
      roles: ["teacher"],
      assigned_subjects: [subject]
    };

    const usernameDocData = {
      uid,
      username,
      email
    };

    try {
      await firestoreCommitWrites(
        projectId,
        [
          {
            update: {
              name: firestoreDocName(projectId, `users/${uid}`),
              fields: toFirestoreFields(userDocData)
            },
            updateTransforms: [
              { fieldPath: "created_at", setToServerValue: "REQUEST_TIME" },
              { fieldPath: "updated_at", setToServerValue: "REQUEST_TIME" }
            ]
          },
          {
            update: {
              name: firestoreDocName(projectId, `usernames/${usernameLower}`),
              fields: toFirestoreFields(usernameDocData)
            },
            currentDocument: { exists: false },
            updateTransforms: [{ fieldPath: "created_at", setToServerValue: "REQUEST_TIME" }]
          },
          {
            update: {
              name: firestoreDocName(projectId, `teacher_invites/${invite_code}`),
              fields: toFirestoreFields({ updated_at: nowIso })
            },
            updateMask: { fieldPaths: ["updated_at"] },
            updateTransforms: [
              {
                fieldPath: "used_count",
                increment: { integerValue: "1" }
              }
            ]
          }
        ],
        adminToken
      );
    } catch (commitErr) {
      await deleteIdentityToolkitAccount(projectId, adminToken, uid);
      console.error("[register-teacher] Firestore commit failed:", commitErr?.message || commitErr);
      return res.status(500).json({
        error: "Không thể hoàn tất lưu hồ sơ giáo viên. Thử lại sau ít giây."
      });
    }

    return res.status(201).json({
      uid,
      username,
      email,
      full_name,
      subject,
      school_name: schoolName
    });
  } catch (err) {
    console.error("[register-teacher] unexpected error:", err);
    return res.status(500).json({
      error: "Không thể đăng ký tài khoản giáo viên lúc này. Kiểm tra kết nối và thử lại."
    });
  }
}
