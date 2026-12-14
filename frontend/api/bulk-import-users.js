import {
  ApiAuthError,
  hasServiceAccount,
  getAdminAccessToken,
  verifyAuthUser,
  requireRole,
  firestoreGetDoc,
  firestoreCommitWrites,
  firestoreDocName,
  toFirestoreFields
} from "./_firebaseAdmin.js";
import { normalizeClassCode } from "./_examLogic.js";
import {
  normalizeRoleInput,
  normalizeSubjectList,
  generateReadablePassword
} from "./_bulkAndScoreboardLogic.js";

const MAX_BATCH_USERS = 80;
const WORKER_CONCURRENCY = 8;

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const pool = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(pool);
  return results;
}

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
    console.error("[bulk-import-users] rollback Auth user failed:", localId, err?.message || err);
  }
}

function mapIdentityErrorMessage(code) {
  const upper = String(code || "").toUpperCase();
  if (upper.includes("EMAIL_EXISTS")) {
    return "Email hoặc mã tài khoản đã tồn tại trong hệ thống";
  }
  if (upper.includes("INVALID_EMAIL")) {
    return "Định dạng email chưa hợp lệ";
  }
  if (upper.includes("WEAK_PASSWORD")) {
    return "Mật khẩu phải có tối thiểu 6 ký tự";
  }
  return "Không tạo được tài khoản trên máy chủ xác thực";
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức gửi yêu cầu không được hỗ trợ." });
  }

  try {
    const authUser = await verifyAuthUser(req);
    requireRole(
      authUser,
      ["admin"],
      "Chỉ Quản trị viên mới có quyền cấp tài khoản hàng loạt."
    );

    if (!hasServiceAccount()) {
      return res.status(503).json({
        code: "SERVER_ADMIN_NOT_CONFIGURED",
        error:
          "Chức năng cấp tài khoản hàng loạt phía máy chủ chưa được kích hoạt. Liên hệ kỹ thuật viên để cấu hình khóa máy chủ."
      });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const rawUsers = Array.isArray(body.users) ? body.users : [];
    if (rawUsers.length === 0) {
      return res.status(400).json({
        error: "Danh sách tài khoản cần nhập đang trống."
      });
    }
    if (rawUsers.length > MAX_BATCH_USERS) {
      return res.status(400).json({
        error: `Mỗi lô chỉ nhập tối đa ${MAX_BATCH_USERS} tài khoản. Chia nhỏ danh sách rồi gửi lại.`
      });
    }

    const adminToken = await getAdminAccessToken();
    const projectId = authUser.projectId;
    const seenInBatch = new Set();

    // Step 1: Pre-normalize & deduplicate within batch
    const prepared = rawUsers.map((raw, idx) => {
      const full_name = String(raw?.full_name || "").trim().slice(0, 120);
      const username = String(raw?.username || "").replace(/\s+/g, "").trim().slice(0, 64);
      const usernameLower = username.toLowerCase();
      const role = normalizeRoleInput(raw?.role);
      const rawClass = String(raw?.class_name || "").trim();
      const class_name =
        role === "student"
          ? normalizeClassCode(rawClass)
          : rawClass.replace(/\s+/g, " ").slice(0, 60);
      const rawPassword = String(raw?.password || "").trim();
      const password = rawPassword || generateReadablePassword(8);
      const rawEmail = String(raw?.email || "").trim().slice(0, 254);
      const email = rawEmail || (usernameLower ? `${usernameLower}@thpt.local` : "");
      let assigned_subjects = [];
      if (role === "teacher") {
        assigned_subjects = normalizeSubjectList(raw?.assigned_subjects);
        if (assigned_subjects.length === 0 && rawClass) {
          assigned_subjects = normalizeSubjectList(rawClass);
        }
      }

      let preError = "";
      if (!full_name) preError = "Thiếu họ và tên";
      else if (!username || username.includes("/")) preError = "Mã tài khoản không hợp lệ";
      else if (password.length < 6) preError = "Mật khẩu phải có tối thiểu 6 ký tự";
      else if (seenInBatch.has(usernameLower)) preError = "Trùng mã tài khoản trong cùng lô";

      if (usernameLower) seenInBatch.add(usernameLower);

      return {
        index: idx,
        full_name,
        username,
        usernameLower,
        role,
        assigned_subjects,
        class_name,
        password,
        email,
        preError
      };
    });

    // Step 2: Process with bounded concurrency worker pool (concurrency = 8)
    const workerResults = await runWithConcurrency(prepared, WORKER_CONCURRENCY, async (item) => {
      if (item.preError) {
        return {
          status: "skipped",
          username: item.username,
          full_name: item.full_name,
          class_name: item.class_name,
          reason: item.preError
        };
      }

      try {
        const existingMap = await firestoreGetDoc(
          projectId,
          `usernames/${item.usernameLower}`,
          adminToken
        );
        if (existingMap.exists) {
          return {
            status: "skipped",
            username: item.username,
            full_name: item.full_name,
            class_name: item.class_name,
            reason: "Mã tài khoản đã tồn tại trong hệ thống"
          };
        }

        const uid = await createIdentityToolkitAccount(projectId, adminToken, {
          email: item.email,
          password: item.password,
          displayName: item.full_name
        });

        return {
          status: "created",
          uid,
          full_name: item.full_name,
          class_name: item.class_name,
          username: item.username,
          usernameLower: item.usernameLower,
          email: item.email,
          password: item.password,
          role: item.role,
          assigned_subjects: item.assigned_subjects
        };
      } catch (err) {
        return {
          status: "skipped",
          username: item.username,
          full_name: item.full_name,
          class_name: item.class_name,
          reason: mapIdentityErrorMessage(err?.code || err?.message)
        };
      }
    });

    const created = [];
    const skipped = [];
    const writes = [];
    const newStudentClasses = new Set();
    const nowDate = new Date();

    for (const r of workerResults) {
      if (r.status === "created") {
        created.push({
          uid: r.uid,
          full_name: r.full_name,
          class_name: r.class_name,
          username: r.username,
          email: r.email,
          password: r.password,
          role: r.role,
          assigned_subjects: r.assigned_subjects
        });
        if (r.role === "student" && r.class_name) {
          newStudentClasses.add(r.class_name);
        }

        writes.push(
          {
            update: {
              name: firestoreDocName(projectId, `users/${r.uid}`),
              fields: toFirestoreFields({
                id: r.uid,
                uid: r.uid,
                username: r.username,
                email: r.email,
                full_name: r.full_name,
                class_name: r.class_name,
                roles: [r.role],
                ...(r.role === "teacher" && Array.isArray(r.assigned_subjects)
                  ? { assigned_subjects: r.assigned_subjects }
                  : {}),
                created_at: nowDate,
                updated_at: nowDate
              })
            },
            currentDocument: { exists: false }
          },
          {
            update: {
              name: firestoreDocName(projectId, `usernames/${r.usernameLower}`),
              fields: toFirestoreFields({
                uid: r.uid,
                username: r.username,
                email: r.email,
                created_at: nowDate
              })
            },
            currentDocument: { exists: false }
          }
        );
      } else {
        skipped.push({
          username: r.username,
          full_name: r.full_name,
          class_name: r.class_name,
          reason: r.reason
        });
      }
    }

    // Step 3: Merge newly discovered student classes into settings/school_profile.classList
    if (newStudentClasses.size > 0) {
      try {
        const profileDoc = await firestoreGetDoc(projectId, "settings/school_profile", adminToken);
        if (profileDoc.exists && profileDoc.data) {
          const existingList = Array.isArray(profileDoc.data.classList)
            ? profileDoc.data.classList
            : [];
          const mergedSet = new Set(existingList.map((c) => normalizeClassCode(c)).filter(Boolean));
          const beforeSize = mergedSet.size;
          for (const cls of newStudentClasses) {
            if (mergedSet.size >= 200) break;
            mergedSet.add(cls);
          }
          if (mergedSet.size > beforeSize) {
            const sortedClasses = Array.from(mergedSet).sort((a, b) => a.localeCompare(b, "vi"));
            writes.push({
              update: {
                name: firestoreDocName(projectId, "settings/school_profile"),
                fields: toFirestoreFields({
                  ...profileDoc.data,
                  classList: sortedClasses,
                  updated_at: nowDate
                })
              }
            });
          }
        }
      } catch (err) {
        console.error("[bulk-import-users] Failed syncing classList:", err?.message || err);
      }
    }

    // Step 4: Single atomic Firestore commit for the entire batch (~161 writes max, well under 500)
    if (writes.length > 0) {
      try {
        await firestoreCommitWrites(projectId, writes, adminToken);
      } catch (commitErr) {
        // Roll back newly created Firebase Auth users to prevent orphaned Auth accounts
        await runWithConcurrency(created, WORKER_CONCURRENCY, async (item) => {
          if (item?.uid) {
            await deleteIdentityToolkitAccount(projectId, adminToken, item.uid);
          }
        });
        throw commitErr;
      }
    }

    return res.status(200).json({
      ok: true,
      created_count: created.length,
      skipped_count: skipped.length,
      created,
      skipped
    });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("[bulk-import-users] Error:", err);
    return res.status(500).json({
      error: "Chưa xử lý được lô tài khoản do kết nối gián đoạn. Kiểm tra mạng và thử lại."
    });
  }
}
