import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  documentId,
  writeBatch,
  serverTimestamp,
  Timestamp,
  onSnapshot
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { auth, db, storage, getSecondaryAuth, isFirebaseConfigured } from "../firebase";
import {
  sanitizeShortAnswer,
  normalizeSubjectList,
  normalizeGradeLevel,
  normalizeSemester,
  getDefaultExamDuration
} from "../constants/thpt2018";
import {
  splitQuestionForStorage,
  stripQuestionToPublic,
  extractAnswerKeyFromQuestion,
  mergeQuestionsWithAnswerKeys,
  gradeQuestionsGdpt2018Server,
  applyViolationDisqualification,
  normalizeClassCode,
  normalizeExamSessionConfig,
  normalizeAccessCode,
  parseIsoTimestampMs,
  redactReviewIfLocked
} from "../../api/_examLogic.js";

function assertReady() {
  if (!isFirebaseConfigured || !auth || !db || !storage) {
    throw new Error(
      "Hệ thống chưa được kết nối máy chủ dữ liệu. Liên hệ Quản trị viên để hoàn tất cấu hình."
    );
  }
}

function toIsoDate(val) {
  if (!val) return new Date().toISOString();
  if (typeof val === "string") return val;
  if (typeof val?.toDate === "function") return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return new Date().toISOString();
}

function normalizeQuestionDoc(id, data) {
  const options = Array.isArray(data.options)
    ? data.options.map((o, idx) => ({
        id: o.id || `${id}_opt_${o.code || idx}`,
        code: o.code || String.fromCharCode(65 + idx),
        text: o.text || "",
        is_correct: Boolean(o.is_correct)
      }))
    : [];
  const svg = data.svgCode ?? data.svg_code ?? null;
  const img = data.imageUrl ?? data.image_url ?? null;
  const note = data.imageNote ?? data.image_note ?? null;

  return {
    id,
    passage: data.passage ?? null,
    text: data.text || "",
    question_type: data.question_type || "multiple_choice",
    points: Number(data.points) || (data.question_type === "true_false" ? 1.0 : data.question_type === "short_answer" ? 0.5 : 0.25),
    order_index: Number(data.order_index) || 0,
    options,
    short_answer: data.short_answer ?? null,
    explanation: data.explanation ?? null,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img,
    imageNote: note,
    image_note: note
  };
}

function countParts(questions) {
  let mc = 0;
  let tf = 0;
  let sa = 0;
  questions.forEach((q) => {
    const t = q.question_type || "multiple_choice";
    if (t === "true_false") tf++;
    else if (t === "short_answer") sa++;
    else mc++;
  });
  return { mc_count: mc, tf_count: tf, sa_count: sa, question_count: questions.length };
}

function formatAuthError(err) {
  const code = err?.code || "";
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found"
  ) {
    return "Sai tên đăng nhập hoặc mật khẩu. Kiểm tra lại thông tin và thử đăng nhập lại.";
  }
  if (code === "auth/email-already-in-use") {
    return "Email hoặc tên đăng nhập này đã được đăng ký. Dùng thông tin khác hoặc đăng nhập.";
  }
  if (code === "auth/weak-password") {
    return "Mật khẩu cần tối thiểu 6 ký tự.";
  }
  if (code === "auth/too-many-requests") {
    return "Thử đăng nhập quá nhiều lần. Đợi ít phút rồi thử lại.";
  }
  return err?.message || "Không thể kết nối máy chủ đăng nhập. Kiểm tra mạng và thử lại.";
}

// --- 1. FIREBASE AUTHENTICATION & USERS ---

export async function resolveEmailFromIdentifier(identifier) {
  assertReady();
  const clean = String(identifier || "").trim();
  if (!clean) throw new Error("Nhập tên đăng nhập hoặc email để tiếp tục.");
  if (clean.includes("@")) return clean;

  const usernameKey = clean.toLowerCase();
  const mapSnap = await getDoc(doc(db, "usernames", usernameKey));
  if (mapSnap.exists()) {
    const data = mapSnap.data();
    if (data?.email) return data.email;
  }
  return `${usernameKey}@thpt.local`;
}

export async function fetchUserProfile(uid) {
  assertReady();
  if (!uid) return null;
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  return {
    id: uid,
    uid,
    username: d.username || "",
    email: d.email || "",
    full_name: d.full_name || "",
    class_name: d.class_name || "",
    roles: Array.isArray(d.roles) && d.roles.length > 0 ? d.roles : ["student"],
    assigned_subjects: Array.isArray(d.assigned_subjects) ? d.assigned_subjects : [],
    created_at: toIsoDate(d.created_at)
  };
}

export async function loginWithFirebase(identifier, password) {
  assertReady();
  try {
    const email = await resolveEmailFromIdentifier(identifier);
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const idToken = await cred.user.getIdToken();
    let profile = await fetchUserProfile(cred.user.uid);
    if (!profile) {
      const derivedUsername = cred.user.email?.split("@")[0] || "user";
      profile = {
        id: cred.user.uid,
        uid: cred.user.uid,
        username: derivedUsername,
        email: cred.user.email || "",
        full_name: cred.user.displayName || "",
        class_name: "",
        roles: ["student"],
        assigned_subjects: []
      };
      await setDoc(doc(db, "users", cred.user.uid), {
        ...profile,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp()
      });
      await setDoc(doc(db, "usernames", derivedUsername.toLowerCase()), {
        uid: cred.user.uid,
        username: derivedUsername,
        email: profile.email,
        created_at: serverTimestamp()
      }).catch(() => {});
    }
    return { token: idToken, user: profile };
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

export async function registerWithFirebase({
  username,
  email,
  password,
  full_name,
  class_name,
  role = "student"
}) {
  assertReady();
  const cleanUser = String(username || "").trim();
  const usernameKey = cleanUser.toLowerCase();
  const cleanEmail = String(email || "").trim() || `${usernameKey}@thpt.local`;

  if (!cleanUser || !password || !full_name) {
    throw new Error("Điền đầy đủ họ tên, tên đăng nhập và mật khẩu.");
  }

  if (role !== "student") {
    throw new Error(
      "Tài khoản Giáo viên do Quản trị viên cấp. Liên hệ Quản trị viên của trường để được tạo tài khoản."
    );
  }

  const dupSnap = await getDoc(doc(db, "usernames", usernameKey));
  if (dupSnap.exists()) {
    throw new Error("Tên đăng nhập đã tồn tại. Chọn tên đăng nhập khác.");
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const profile = {
      id: cred.user.uid,
      uid: cred.user.uid,
      username: cleanUser,
      email: cleanEmail,
      full_name: String(full_name).trim(),
      class_name: String(class_name || "").trim(),
      roles: ["student"],
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    };
    const batch = writeBatch(db);
    batch.set(doc(db, "users", cred.user.uid), profile);
    batch.set(doc(db, "usernames", usernameKey), {
      uid: cred.user.uid,
      username: cleanUser,
      email: cleanEmail,
      created_at: serverTimestamp()
    });
    await batch.commit();
    return { user: { ...profile, created_at: new Date().toISOString() } };
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

export async function logoutFromFirebase() {
  if (auth) await signOut(auth);
}

export async function sendFirebasePasswordReset(identifier) {
  assertReady();
  try {
    const email = await resolveEmailFromIdentifier(identifier);
    if (email.endsWith("@thpt.local")) {
      throw new Error("Tài khoản này chưa gắn email thật. Liên hệ Quản trị viên để đặt lại mật khẩu.");
    }
    await sendPasswordResetEmail(auth, email);
    return email;
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

export async function updateMyProfile(uid, { full_name, email, class_name }) {
  assertReady();
  await updateDoc(doc(db, "users", uid), {
    full_name: String(full_name || "").trim(),
    email: String(email || "").trim(),
    class_name: String(class_name || "").trim(),
    updated_at: serverTimestamp()
  });
  return fetchUserProfile(uid);
}

export async function changeMyPassword(currentPassword, newPassword) {
  assertReady();
  const curUser = auth.currentUser;
  if (!curUser || !curUser.email) {
    throw new Error("Phiên đăng nhập không hợp lệ.");
  }
  try {
    const credential = EmailAuthProvider.credential(curUser.email, currentPassword);
    await reauthenticateWithCredential(curUser, credential);
    await updatePassword(curUser, newPassword);
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

const USER_PROFILE_CACHE = new Map();
const USER_PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;

export async function getUsersByIds(uids = []) {
  assertReady();
  const uniqueIds = Array.from(
    new Set((Array.isArray(uids) ? uids : []).map((id) => String(id || "").trim()).filter(Boolean))
  );
  const result = {};
  const missing = [];
  const now = Date.now();

  for (const uid of uniqueIds) {
    const cached = USER_PROFILE_CACHE.get(uid);
    if (cached && cached.expiresAt > now) {
      result[uid] = cached.value;
    } else {
      missing.push(uid);
    }
  }

  // Firestore 'in' query supports up to 30 document IDs per batch
  for (let i = 0; i < missing.length; i += 30) {
    const chunk = missing.slice(i, i + 30);
    const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", chunk)));
    snap.docs.forEach((d) => {
      const data = d.data() || {};
      const val = {
        id: d.id,
        username: data.username || "",
        fullName: data.full_name || data.username || "",
        className: data.class_name || ""
      };
      result[d.id] = val;
      USER_PROFILE_CACHE.set(d.id, { value: val, expiresAt: now + USER_PROFILE_CACHE_TTL_MS });
    });
  }

  return result;
}

export async function bulkImportUsersViaApi(usersBatch = []) {
  assertReady();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let idToken = "";
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let resp;
  try {
    resp = await fetch("/api/bulk-import-users", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ users: usersBatch })
    });
  } catch {
    throw new Error("Không kết nối được máy chủ cấp tài khoản. Kiểm tra mạng và thử lại.");
  }

  // Local dev fallback when serverless API route is absent in `vite dev`
  if (resp.status === 404 && import.meta.env.DEV) {
    const created = [];
    const skipped = [];
    for (const item of usersBatch) {
      try {
        const uid = await adminCreateUser({
          role: item.role,
          full_name: item.full_name,
          class_name: item.class_name,
          username: item.username,
          email: item.email,
          password: item.password,
          assigned_subjects: item.assigned_subjects || []
        });
        created.push({ ...item, uid });
      } catch (err) {
        skipped.push({
          username: item.username,
          full_name: item.full_name,
          class_name: item.class_name,
          reason: err?.message || "Không thể tạo tài khoản"
        });
      }
    }
    return {
      ok: true,
      created_count: created.length,
      skipped_count: skipped.length,
      created,
      skipped
    };
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      data?.error || "Chưa xử lý được lô tài khoản. Kiểm tra lại dữ liệu và thử lại."
    );
  }
  return data;
}

export async function listAllUsers() {
  assertReady();
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => ({
      id: d.id,
      ...d.data(),
      roles: Array.isArray(d.data().roles) ? d.data().roles : ["student"],
      assigned_subjects: Array.isArray(d.data().assigned_subjects)
        ? d.data().assigned_subjects
        : [],
      created_at: toIsoDate(d.data().created_at)
    }))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function adminCreateUser({
  role,
  full_name,
  class_name,
  username,
  email,
  password,
  assigned_subjects = []
}) {
  assertReady();
  const cleanUser = String(username || "").trim();
  const usernameKey = cleanUser.toLowerCase();
  const cleanEmail = String(email || "").trim() || `${usernameKey}@thpt.local`;
  const normalizedRole = role === "teacher" || role === "admin" ? role : "student";
  const cleanSubjects =
    normalizedRole === "teacher" ? normalizeSubjectList(assigned_subjects) : [];

  const [mapSnap, dupSnap] = await Promise.all([
    getDoc(doc(db, "usernames", usernameKey)),
    getDocs(query(collection(db, "users"), where("username", "==", cleanUser)))
  ]);
  if (mapSnap.exists() || !dupSnap.empty) {
    throw new Error("Tên đăng nhập đã tồn tại. Chọn tên đăng nhập khác.");
  }

  const secAuth = getSecondaryAuth();
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, cleanEmail, password);
    const uid = cred.user.uid;
    const batch = writeBatch(db);
    batch.set(doc(db, "users", uid), {
      id: uid,
      uid,
      username: cleanUser,
      email: cleanEmail,
      full_name: String(full_name || "").trim(),
      class_name: String(class_name || "").trim(),
      roles: [normalizedRole],
      ...(normalizedRole === "teacher" ? { assigned_subjects: cleanSubjects } : {}),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });
    batch.set(doc(db, "usernames", usernameKey), {
      uid,
      username: cleanUser,
      email: cleanEmail,
      created_at: serverTimestamp()
    });
    await batch.commit();
    await signOut(secAuth);
    return uid;
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

export async function adminUpdateTeacherSubjects(uid, subjects = []) {
  assertReady();
  const cleanSubjects = normalizeSubjectList(subjects);
  await updateDoc(doc(db, "users", uid), {
    assigned_subjects: cleanSubjects,
    updated_at: serverTimestamp()
  });
  return cleanSubjects;
}

export async function adminUpdateUserRole(uid, newRole) {
  assertReady();
  await updateDoc(doc(db, "users", uid), {
    roles: [newRole],
    updated_at: serverTimestamp()
  });
}

export async function adminDeleteUser(uid) {
  const idToken = await getCurrentIdTokenOrThrow();
  let resp;
  try {
    resp = await fetch(`/api/admin-users?uid=${encodeURIComponent(uid)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${idToken}` }
    });
  } catch {
    throw new Error("Không kết nối được tới máy chủ để xóa tài khoản. Kiểm tra mạng và thử lại.");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể xóa tài khoản này.");
  }
  return data;
}

// --- 2. EXAMS & QUESTIONS (FIRESTORE) ---

function createForbiddenSubjectError(subject) {
  const err = new Error(
    `Đề thi này thuộc môn ${subject || "khác"}, nằm ngoài bộ môn bạn phụ trách.`
  );
  err.code = "FORBIDDEN_SUBJECT";
  err.examSubject = subject || "";
  return err;
}

export async function listExams({ allowedSubjects = null } = {}) {
  assertReady();
  if (Array.isArray(allowedSubjects)) {
    const cleanSubjects = Array.from(
      new Set(allowedSubjects.map((s) => String(s || "").trim()).filter(Boolean))
    );
    if (cleanSubjects.length === 0) return [];
    const q = query(
      collection(db, "exams"),
      where("subject", "in", cleanSubjects.slice(0, 10))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          created_at: toIsoDate(data.created_at),
          updated_at: toIsoDate(data.updated_at)
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  const q = query(collection(db, "exams"), orderBy("created_at", "desc"));
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      created_at: toIsoDate(data.created_at),
      updated_at: toIsoDate(data.updated_at)
    };
  });
}

export async function createExam(payload) {
  assertReady();
  const sessionCfg = normalizeExamSessionConfig(payload);
  const startMs = parseIsoTimestampMs(sessionCfg.start_at);
  const endMs = parseIsoTimestampMs(sessionCfg.end_at);
  if (startMs !== null && endMs !== null && endMs <= startMs) {
    throw new Error("Giờ đóng đề phải sau giờ mở đề. Chọn lại mốc thời gian kết thúc ca thi.");
  }

  const cleanAccessCode = normalizeAccessCode(payload?.access_code);
  const hasAccessCode = Boolean(cleanAccessCode);

  const resolvedSubject = payload.subject || "Toán";

  const docRef = await addDoc(collection(db, "exams"), {
    title: String(payload.title || "").trim(),
    subject: resolvedSubject,
    grade_level: normalizeGradeLevel(payload.grade_level),
    semester: normalizeSemester(payload.semester, { allowMixed: true, defaultValue: "1" }),
    duration: Number(payload.duration) || getDefaultExamDuration(resolvedSubject),
    anti_cheat_enabled: Boolean(payload.anti_cheat_enabled),
    max_violations: Number(payload.max_violations) || 3,
    exam_mode: sessionCfg.exam_mode,
    target_classes: sessionCfg.target_classes,
    start_at: sessionCfg.start_at,
    end_at: sessionCfg.end_at,
    max_attempts: sessionCfg.max_attempts,
    has_access_code: hasAccessCode,
    show_answers_mode: sessionCfg.show_answers_mode,
    created_by: payload.created_by || auth.currentUser?.uid || "",
    mc_count: 0,
    tf_count: 0,
    sa_count: 0,
    question_count: 0,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });

  if (hasAccessCode) {
    await setDoc(doc(db, "exams", docRef.id, "session_secret", "config"), {
      access_code: cleanAccessCode,
      updated_at: serverTimestamp()
    });
  }

  return { id: docRef.id };
}

export async function addQuestionsBatchToExam(examId, questions) {
  assertReady();
  const qCol = collection(db, "exams", examId, "questions");
  const kCol = collection(db, "exams", examId, "answer_keys");

  const existingSnap = await getDocs(qCol);
  let order = existingSnap.size;
  const allForCount = existingSnap.docs.map((d) => d.data());

  const list = Array.isArray(questions) ? questions : [];
  // Chunk to stay well under Firestore's 500 writes/batch limit (2 writes per question)
  const CHUNK_SIZE = 200;
  for (let start = 0; start < list.length; start += CHUNK_SIZE) {
    const chunk = list.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rawQ of chunk) {
      order += 1;
      const qRef = doc(qCol);
      const kRef = doc(kCol, qRef.id);
      const { publicQuestion, answerKey } = splitQuestionForStorage(rawQ, qRef.id, order);

      batch.set(qRef, {
        ...publicQuestion,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp()
      });
      batch.set(kRef, {
        ...answerKey,
        updated_at: serverTimestamp()
      });
      allForCount.push(publicQuestion);
    }

    const isLastChunk = start + CHUNK_SIZE >= list.length;
    if (isLastChunk) {
      const counts = countParts(allForCount);
      batch.update(doc(db, "exams", examId), {
        ...counts,
        updated_at: serverTimestamp()
      });
    }
    await batch.commit();
  }

  if (list.length === 0) {
    const counts = countParts(allForCount);
    await updateDoc(doc(db, "exams", examId), {
      ...counts,
      updated_at: serverTimestamp()
    });
  }
}

export async function getExamForStudent(examId) {
  assertReady();
  const examSnap = await getDoc(doc(db, "exams", examId));
  if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");

  const qSnap = await getDocs(
    query(collection(db, "exams", examId, "questions"), orderBy("order_index", "asc"))
  );
  const questions = qSnap.docs.map((d) => ({
    id: d.id,
    ...stripQuestionToPublic(d.data(), d.id)
  }));

  return {
    exam: { id: examSnap.id, ...examSnap.data() },
    questions
  };
}

export async function getExamWithAnswers(examId, { allowedSubjects = null } = {}) {
  assertReady();
  const examSnap = await getDoc(doc(db, "exams", examId));
  if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");

  const examData = examSnap.data();
  const examSubject = String(examData?.subject || "").trim();
  if (Array.isArray(allowedSubjects) && !allowedSubjects.includes(examSubject)) {
    throw createForbiddenSubjectError(examSubject);
  }

  const [qSnap, kSnap] = await Promise.all([
    getDocs(query(collection(db, "exams", examId, "questions"), orderBy("order_index", "asc"))),
    getDocs(collection(db, "exams", examId, "answer_keys"))
  ]);

  const publicQuestions = qSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const answerKeysById = {};
  kSnap.docs.forEach((d) => {
    answerKeysById[d.id] = d.data();
  });

  const questions = mergeQuestionsWithAnswerKeys(publicQuestions, answerKeysById);
  return {
    exam: { id: examSnap.id, ...examData },
    questions
  };
}

const SECRET_QUESTION_FIELDS = new Set([
  "short_answer",
  "explanation",
  "imageNote",
  "image_note",
  "options_key"
]);

export async function updateExamQuestionField(examId, qId, patch) {
  assertReady();
  const publicPatch = {};
  const secretPatch = {};

  for (const [k, v] of Object.entries(patch || {})) {
    if (SECRET_QUESTION_FIELDS.has(k)) {
      secretPatch[k] = v;
    } else if (k === "options" && Array.isArray(v)) {
      publicPatch.options = v.map((o, idx) => ({
        id: o.id || `${qId}_opt_${o.code || idx}`,
        code: o.code || String.fromCharCode(65 + idx),
        text: String(o.text ?? "")
      }));
      secretPatch.options_key = v.map((o, idx) => ({
        id: o.id || `${qId}_opt_${o.code || idx}`,
        code: o.code || String.fromCharCode(65 + idx),
        is_correct: Boolean(o.is_correct)
      }));
    } else {
      publicPatch[k] = v;
    }
  }

  const tasks = [];
  if (Object.keys(publicPatch).length > 0) {
    tasks.push(
      updateDoc(doc(db, "exams", examId, "questions", qId), {
        ...publicPatch,
        updated_at: serverTimestamp()
      })
    );
  }
  if (Object.keys(secretPatch).length > 0) {
    const kRef = doc(db, "exams", examId, "answer_keys", qId);
    const [kSnap, qSnap] = await Promise.all([
      getDoc(kRef),
      getDoc(doc(db, "exams", examId, "questions", qId))
    ]);
    const baseKey = kSnap.exists()
      ? kSnap.data()
      : qSnap.exists()
        ? extractAnswerKeyFromQuestion(qSnap.data(), qId)
        : { question_type: "multiple_choice", options_key: [], short_answer: null, explanation: null };
    if ("imageNote" in secretPatch && !("image_note" in secretPatch)) {
      secretPatch.image_note = secretPatch.imageNote;
    }
    if ("image_note" in secretPatch && !("imageNote" in secretPatch)) {
      secretPatch.imageNote = secretPatch.image_note;
    }
    tasks.push(
      setDoc(kRef, {
        ...baseKey,
        ...secretPatch,
        updated_at: serverTimestamp()
      })
    );
  }
  await Promise.all(tasks);
}

export async function updateExamOptionText(examId, qId, optId, newText) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const snap = await getDoc(qRef);
  if (!snap.exists()) return;
  const options = (snap.data().options || []).map((o, idx) => {
    const id = o.id || `${qId}_opt_${o.code || idx}`;
    return {
      id,
      code: o.code || String.fromCharCode(65 + idx),
      text: id === optId ? newText : String(o.text ?? "")
    };
  });
  await updateDoc(qRef, { options, updated_at: serverTimestamp() });
}

export async function setExamCorrectOption(examId, qId, optId) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const kRef = doc(db, "exams", examId, "answer_keys", qId);
  const [qSnap, kSnap] = await Promise.all([getDoc(qRef), getDoc(kRef)]);
  if (!qSnap.exists()) return;

  const qData = qSnap.data();
  const baseKey = kSnap.exists()
    ? kSnap.data()
    : extractAnswerKeyFromQuestion(qData, qId);

  const optionsKey = (qData.options || []).map((o, idx) => {
    const id = o.id || `${qId}_opt_${o.code || idx}`;
    return {
      id,
      code: o.code || String.fromCharCode(65 + idx),
      is_correct: id === optId
    };
  });

  await setDoc(kRef, {
    ...baseKey,
    question_type: qData.question_type || baseKey.question_type || "multiple_choice",
    options_key: optionsKey,
    updated_at: serverTimestamp()
  });
}

export async function setExamTrueFalseOption(examId, qId, optId, isCorrect) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const kRef = doc(db, "exams", examId, "answer_keys", qId);
  const [qSnap, kSnap] = await Promise.all([getDoc(qRef), getDoc(kRef)]);
  if (!qSnap.exists()) return;

  const qData = qSnap.data();
  const baseKey = kSnap.exists()
    ? kSnap.data()
    : extractAnswerKeyFromQuestion(qData, qId);
  const prevKeyOpts = Array.isArray(baseKey.options_key) ? baseKey.options_key : [];

  const optionsKey = (qData.options || []).map((o, idx) => {
    const id = o.id || `${qId}_opt_${o.code || idx}`;
    const code = o.code || ["a", "b", "c", "d"][idx] || "a";
    const prev = prevKeyOpts.find((ko) => ko.id === id || ko.code === code);
    return {
      id,
      code,
      is_correct: id === optId ? Boolean(isCorrect) : Boolean(prev?.is_correct ?? o.is_correct)
    };
  });

  await setDoc(kRef, {
    ...baseKey,
    question_type: "true_false",
    options_key: optionsKey,
    updated_at: serverTimestamp()
  });
}

export async function updateExamAntiCheat(examId, enabled, maxViolations) {
  assertReady();
  const safeMax = Math.max(1, Math.min(20, Number(maxViolations) || 3));
  await updateDoc(doc(db, "exams", examId), {
    anti_cheat_enabled: Boolean(enabled),
    max_violations: safeMax,
    updated_at: serverTimestamp()
  });
  return { anti_cheat_enabled: Boolean(enabled), max_violations: safeMax };
}

export async function getExamSessionSecret(examId) {
  assertReady();
  const snap = await getDoc(doc(db, "exams", examId, "session_secret", "config"));
  if (!snap.exists()) return { access_code: "" };
  return { access_code: String(snap.data()?.access_code || "") };
}

export async function updateExamSessionSettings(examId, settings = {}) {
  assertReady();
  const sessionCfg = normalizeExamSessionConfig(settings);
  const startMs = parseIsoTimestampMs(sessionCfg.start_at);
  const endMs = parseIsoTimestampMs(sessionCfg.end_at);
  if (startMs !== null && endMs !== null && endMs <= startMs) {
    throw new Error("Giờ đóng đề phải sau giờ mở đề. Chọn lại mốc thời gian kết thúc ca thi.");
  }

  const updatePayload = {
    exam_mode: sessionCfg.exam_mode,
    target_classes: sessionCfg.target_classes,
    start_at: sessionCfg.start_at,
    end_at: sessionCfg.end_at,
    max_attempts: sessionCfg.max_attempts,
    show_answers_mode: sessionCfg.show_answers_mode,
    updated_at: serverTimestamp()
  };

  if ("anti_cheat_enabled" in settings) {
    updatePayload.anti_cheat_enabled = Boolean(settings.anti_cheat_enabled);
  }
  if ("max_violations" in settings) {
    updatePayload.max_violations = Math.max(1, Math.min(20, Number(settings.max_violations) || 3));
  }

  let cleanAccessCode = undefined;
  if ("access_code" in settings) {
    cleanAccessCode = normalizeAccessCode(settings.access_code);
    updatePayload.has_access_code = Boolean(cleanAccessCode);
  }

  await updateDoc(doc(db, "exams", examId), updatePayload);

  if (cleanAccessCode !== undefined) {
    await setDoc(doc(db, "exams", examId, "session_secret", "config"), {
      access_code: cleanAccessCode,
      updated_at: serverTimestamp()
    });
  }

  return {
    ...sessionCfg,
    has_access_code:
      cleanAccessCode !== undefined ? Boolean(cleanAccessCode) : sessionCfg.has_access_code,
    ...(cleanAccessCode !== undefined ? { access_code: cleanAccessCode || "" } : {}),
    ...("anti_cheat_enabled" in updatePayload
      ? { anti_cheat_enabled: updatePayload.anti_cheat_enabled }
      : {}),
    ...("max_violations" in updatePayload ? { max_violations: updatePayload.max_violations } : {})
  };
}

export async function deleteExam(examId) {
  assertReady();
  const [qSnap, kSnap] = await Promise.all([
    getDocs(collection(db, "exams", examId, "questions")),
    getDocs(collection(db, "exams", examId, "answer_keys"))
  ]);
  const allRefs = [
    ...qSnap.docs.map((d) => d.ref),
    ...kSnap.docs.map((d) => d.ref),
    doc(db, "exams", examId, "session_secret", "config"),
    doc(db, "exams", examId)
  ];
  const CHUNK_SIZE = 450;
  for (let i = 0; i < allRefs.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    allRefs.slice(i, i + CHUNK_SIZE).forEach((refDoc) => batch.delete(refDoc));
    await batch.commit();
  }
}

// --- 3. LƯU TRỮ HÌNH ẢNH (VERCEL BLOB QUA /api/upload-image, FALLBACK FIREBASE STORAGE) ---

function formatStorageError(err) {
  if (err?.isUploadApiError && err?.message) {
    return err.message;
  }
  const code = String(err?.code || "");
  if (code === "storage/unauthorized" || code === "storage/unauthenticated") {
    return "Chưa có quyền tải ảnh lên kho lưu trữ. Đăng nhập lại và thử lại.";
  }
  if (code === "storage/quota-exceeded") {
    return "Kho lưu trữ ảnh đã hết dung lượng. Liên hệ Quản trị viên để kiểm tra.";
  }
  if (code === "storage/bucket-not-found" || code === "storage/project-not-found" || code === "storage/unknown") {
    return "Kho lưu trữ ảnh chưa sẵn sàng. Liên hệ Quản trị viên để kiểm tra cấu hình lưu trữ.";
  }
  return "Chưa thể tải ảnh minh họa lên máy chủ lưu trữ. Kiểm tra kết nối mạng và thử lại.";
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Không thể đọc dữ liệu tệp ảnh."));
    reader.readAsDataURL(blob);
  });
}

async function uploadImageViaApiOrStorage(blobOrFile, { folder, subPrefix = "", filename = "", contentType = "" }) {
  const mime = String(contentType || blobOrFile?.type || "image/png").toLowerCase();
  const currentUser = auth?.currentUser;

  if (currentUser && typeof fetch === "function") {
    try {
      const idToken = await currentUser.getIdToken();
      const dataBase64 = await blobToBase64(blobOrFile);
      const resp = await fetch("/api/upload-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          dataBase64,
          contentType: mime,
          folder,
          subPrefix,
          filename
        })
      });

      // Nếu chạy local Vite thuần (không có Vercel serverless API -> 404), chuyển xuống fallback Firebase Storage
      if (resp.status !== 404) {
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.url) {
          return data.url;
        }
        const apiErr = new Error(
          data?.error || "Không tải được ảnh lên máy chủ lưu trữ. Thử lại sau ít phút."
        );
        apiErr.isUploadApiError = true;
        if (resp.status === 401 || resp.status === 403 || resp.status === 503) {
          apiErr.code = "storage/unauthorized";
        }
        throw apiErr;
      }
    } catch (err) {
      if (err?.isUploadApiError) throw err;
      // Lỗi mạng cục bộ ở môi trường dev -> thử fallback Firebase Storage
    }
  }

  let ext = "png";
  if (mime.includes("svg")) ext = "svg";
  else if (mime.includes("webp")) ext = "webp";
  else if (mime.includes("jpeg") || mime.includes("jpg")) ext = "jpg";
  else if (mime.includes("gif")) ext = "gif";

  const safeName = (filename || `${Date.now()}`).replace(/\.(png|jpe?g|webp|gif|svg)$/i, "");
  const storagePath = subPrefix
    ? `${folder}/${subPrefix}/${safeName}.${ext}`
    : `${folder}/${safeName}.${ext}`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, blobOrFile, { contentType: mime });
  return getDownloadURL(storageRef);
}

export async function uploadQuestionImageToStorage(examId, qId, file) {
  assertReady();
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Tệp không phải định dạng ảnh hợp lệ.");
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("Ảnh quá lớn (tối đa 4MB).");
  }
  try {
    const finalBlob = await compressImageBlobIfNeeded(file);
    const downloadUrl = await uploadImageViaApiOrStorage(finalBlob, {
      folder: "exam-images",
      subPrefix: examId,
      filename: `${qId}_${Date.now()}`,
      contentType: finalBlob.type || file.type
    });

    await updateDoc(doc(db, "exams", examId, "questions", qId), {
      imageUrl: downloadUrl,
      image_url: downloadUrl,
      updated_at: serverTimestamp()
    });
    return downloadUrl;
  } catch (err) {
    throw new Error(formatStorageError(err));
  }
}

export async function uploadBankImageToStorage(file) {
  assertReady();
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Tệp không phải định dạng ảnh hợp lệ.");
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("Ảnh quá lớn (tối đa 4MB).");
  }
  const uid = auth.currentUser?.uid || "anonymous";
  try {
    const finalBlob = await compressImageBlobIfNeeded(file);
    return await uploadImageViaApiOrStorage(finalBlob, {
      folder: "bank-images",
      filename: `${uid}_${Date.now()}`,
      contentType: finalBlob.type || file.type
    });
  } catch (err) {
    throw new Error(formatStorageError(err));
  }
}

const MAX_AUTO_IMAGE_BYTES = 1.5 * 1024 * 1024;

async function compressImageBlobIfNeeded(blob) {
  if (!blob || blob.size <= MAX_AUTO_IMAGE_BYTES) return blob;
  if (typeof window === "undefined" || typeof document === "undefined") return blob;
  if (String(blob.type || "").includes("svg")) return blob;

  const srcUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không thể nén ảnh minh họa."));
      el.src = srcUrl;
    });
    const maxDim = 1600;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(w, h, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const webp = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", 0.86)
    );
    if (webp && webp.size < blob.size) return webp;
    const png = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png", 0.9)
    );
    return png && png.size < blob.size ? png : blob;
  } catch {
    return blob;
  } finally {
    URL.revokeObjectURL(srcUrl);
  }
}

/**
 * Tải hàng loạt ảnh minh họa đã tách tự động (localImageBlob) lên Firebase Storage
 * với giới hạn đồng thời 4 luồng và tự nén nhẹ nếu ảnh vượt 1,5 MB.
 */
export async function uploadImportedQuestionImages(
  questions = [],
  { target = "bank", examId = "", onProgress, continueOnError = true } = {}
) {
  assertReady();
  const list = Array.isArray(questions) ? questions.map((q) => ({ ...q })) : [];
  const pendingIndices = [];
  list.forEach((q, idx) => {
    const hasRemote = /^https?:\/\//i.test(String(q?.image_url || q?.imageUrl || "").trim());
    if (!hasRemote && q?.localImageBlob instanceof Blob) {
      pendingIndices.push(idx);
    }
  });

  if (pendingIndices.length === 0) {
    return { questions: list, uploadedCount: 0, failedCount: 0, errorMessage: "" };
  }

  const uid = auth.currentUser?.uid || "anonymous";
  const total = pendingIndices.length;
  let uploaded = 0;
  let failed = 0;
  let firstErrorMsg = "";
  let fatalStorageAbort = false;
  let cursor = 0;
  const CONCURRENCY = 4;

  const FATAL_STORAGE_CODES = new Set([
    "storage/unknown",
    "storage/unauthorized",
    "storage/unauthenticated",
    "storage/bucket-not-found",
    "storage/project-not-found"
  ]);

  const worker = async () => {
    while (cursor < pendingIndices.length) {
      const idx = pendingIndices[cursor++];
      const q = list[idx];
      if (fatalStorageAbort) {
        failed += 1;
        list[idx] = { ...q, localImageBlob: null };
        continue;
      }

      try {
        const finalBlob = await compressImageBlobIfNeeded(q.localImageBlob);
        const mime = String(finalBlob.type || "image/png");
        const isExamTarget = target === "exam" && Boolean(examId);
        const downloadUrl = await uploadImageViaApiOrStorage(finalBlob, {
          folder: isExamTarget ? "exam-images" : "bank-images",
          subPrefix: isExamTarget ? examId : "",
          filename: isExamTarget
            ? `q_${idx + 1}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
            : `${uid}_${idx + 1}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          contentType: mime
        });

        list[idx] = {
          ...q,
          imageUrl: downloadUrl,
          image_url: downloadUrl,
          localImageBlob: null
        };
        uploaded += 1;
        if (typeof onProgress === "function") {
          onProgress({ uploaded, total });
        }
      } catch (err) {
        const msg = formatStorageError(err);
        if (!continueOnError) {
          throw new Error(msg);
        }
        if (!firstErrorMsg) firstErrorMsg = msg;
        if (FATAL_STORAGE_CODES.has(String(err?.code || ""))) {
          fatalStorageAbort = true;
        }
        failed += 1;
        list[idx] = {
          ...q,
          localImageBlob: null,
          imageNote: q.imageNote || q.image_note || "Chưa tải được hình minh họa lên kho lưu trữ.",
          image_note: q.image_note || q.imageNote || "Chưa tải được hình minh họa lên kho lưu trữ."
        };
      }
    }
  };

  const pool = Array.from({ length: Math.min(CONCURRENCY, pendingIndices.length) }, () => worker());
  await Promise.all(pool);
  return {
    questions: list,
    uploadedCount: uploaded,
    failedCount: failed,
    errorMessage: firstErrorMsg
  };
}

export async function removeQuestionMediaFromFirestore(examId, qId) {
  assertReady();
  await updateDoc(doc(db, "exams", examId, "questions", qId), {
    imageUrl: null,
    image_url: null,
    svgCode: null,
    svg_code: null,
    updated_at: serverTimestamp()
  });
}

// --- 4. QUESTION BANKS (FIRESTORE) ---

export async function listBankSubjects({ allowedSubjects = null } = {}) {
  assertReady();
  if (Array.isArray(allowedSubjects)) {
    return Array.from(
      new Set(allowedSubjects.map((s) => String(s || "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "vi"));
  }
  const snap = await getDocs(collection(db, "question_banks"));
  const set = new Set();
  snap.docs.forEach((d) => {
    const sub = d.data()?.subject;
    if (sub) set.add(sub);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
}

function getTimestampMs(val) {
  if (!val) return 0;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function listBankBySubject(subject, { allowedSubjects = null } = {}) {
  assertReady();
  const cleanSub = String(subject || "").trim();
  if (!cleanSub) return [];
  if (Array.isArray(allowedSubjects) && !allowedSubjects.includes(cleanSub)) {
    return [];
  }
  const q = query(collection(db, "question_banks"), where("subject", "==", cleanSub));
  const snap = await getDocs(q);
  const PART_RANK = { multiple_choice: 0, true_false: 1, short_answer: 2 };
  const docs = [...snap.docs].sort((a, b) => {
    const dataA = a.data();
    const dataB = b.data();
    const tA = getTimestampMs(dataA?.created_at);
    const tB = getTimestampMs(dataB?.created_at);
    if (tA !== tB) return tA - tB;
    const pA = PART_RANK[dataA?.question_type] ?? 0;
    const pB = PART_RANK[dataB?.question_type] ?? 0;
    if (pA !== pB) return pA - pB;
    return a.id.localeCompare(b.id);
  });
  return docs.map((d) => ({
    id: d.id,
    ...normalizeQuestionDoc(d.id, d.data()),
    subject: d.data().subject,
    grade_level: normalizeGradeLevel(d.data().grade_level),
    semester: d.data().semester || ""
  }));
}

function buildBankQuestionDoc(subject, gradeLevel, rawQ, includeCreatedBy = true, semester = "1") {
  const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawQ?.question_type)
    ? rawQ.question_type
    : "multiple_choice";
  const svgRaw = rawQ?.svgCode || rawQ?.svg_code || "";
  const svg = svgRaw ? String(svgRaw).slice(0, 100000) : null;
  const imgRaw = rawQ?.imageUrl || rawQ?.image_url || "";
  const img = /^https?:\/\//i.test(String(imgRaw).trim())
    ? String(imgRaw).trim().slice(0, 2048)
    : null;
  const noteRaw = rawQ?.imageNote || rawQ?.image_note || "";
  const note = noteRaw ? String(noteRaw).trim().slice(0, 1000) : null;
  const passageRaw = rawQ?.passage ? String(rawQ.passage).trim().slice(0, 30000) : "";
  const explanationRaw = rawQ?.explanation ? String(rawQ.explanation).trim().slice(0, 15000) : null;

  const docData = {
    subject: String(subject || "Toán").trim().slice(0, 100),
    grade_level: normalizeGradeLevel(gradeLevel),
    semester: normalizeSemester(rawQ?.semester ?? semester, { allowMixed: false, defaultValue: "1" }),
    question_type: qType,
    text: String(rawQ?.text || "").trim().slice(0, 15000),
    options: Array.isArray(rawQ?.options) ? rawQ.options.slice(0, 10) : [],
    short_answer: qType === "short_answer" ? sanitizeShortAnswer(rawQ?.short_answer || "") || null : null,
    explanation: explanationRaw,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img,
    imageNote: note,
    image_note: note
  };

  if (passageRaw) {
    docData.passage = passageRaw;
  }
  if (includeCreatedBy) {
    docData.created_by = auth.currentUser?.uid || "";
    docData.created_at = serverTimestamp();
  } else {
    docData.updated_at = serverTimestamp();
  }
  return docData;
}

export async function createBankQuestion(payload) {
  assertReady();
  const docData = buildBankQuestionDoc(
    payload.subject,
    payload.grade_level,
    payload,
    true,
    payload.semester || "1"
  );
  const docRef = await addDoc(collection(db, "question_banks"), docData);
  return docRef.id;
}

export async function createBankQuestionsBatch(subject, gradeLevel, questions, semester = "1") {
  assertReady();
  const list = (Array.isArray(questions) ? questions : []).filter(
    (q) => String(q?.text || "").trim().length > 0
  );
  const baseMs = Date.now();
  const batchSuffix = Math.random().toString(36).slice(2, 6);
  for (let i = 0; i < list.length; i += 400) {
    const batch = writeBatch(db);
    list.slice(i, i + 400).forEach((rawQ, idx) => {
      const globalIdx = i + idx;
      const docId = `q_${baseMs}_${String(globalIdx).padStart(4, "0")}_${batchSuffix}`;
      const refDoc = doc(db, "question_banks", docId);
      const docData = buildBankQuestionDoc(subject, gradeLevel, rawQ, true, semester);
      // Gán mốc created_at tăng dần 1ms/câu và ID có thứ tự để bảo toàn chính xác thứ tự Câu 1 -> N khi tải lại
      docData.created_at = Timestamp.fromMillis(baseMs + globalIdx);
      batch.set(refDoc, docData);
    });
    await batch.commit();
  }
}

export async function updateBankQuestion(bankId, payload) {
  assertReady();
  const docData = buildBankQuestionDoc(
    payload.subject,
    payload.grade_level,
    payload,
    false,
    payload.semester || "1"
  );
  await updateDoc(doc(db, "question_banks", bankId), docData);
}

export async function deleteBankQuestion(bankId) {
  assertReady();
  await deleteDoc(doc(db, "question_banks", bankId));
}

// --- 5. DRAFTS, SUBMISSIONS, GDPT 2018 SCORING & VIOLATIONS ---

export async function getExamDraft(examId, userId) {
  assertReady();
  const snap = await getDoc(doc(db, "drafts", `${examId}_${userId}`));
  return snap.exists() ? snap.data() : null;
}

export async function saveExamDraft({ exam_id, user_id, answers, remaining_seconds, violations }) {
  assertReady();
  await setDoc(
    doc(db, "drafts", `${exam_id}_${user_id}`),
    {
      exam_id,
      user_id,
      answers: answers || {},
      remaining_seconds: Number(remaining_seconds) || 0,
      violations: Array.isArray(violations) ? violations : [],
      updated_at: serverTimestamp()
    },
    { merge: true }
  );
}

export async function deleteExamDraft(examId, userId) {
  assertReady();
  await deleteDoc(doc(db, "drafts", `${examId}_${userId}`)).catch(() => {});
}

export function gradeQuestionsGdpt2018(questions, answers) {
  return gradeQuestionsGdpt2018Server(questions, answers);
}

export async function verifyExamSession({ exam_id, access_code = "" }) {
  assertReady();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let idToken = "";
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let resp;
  try {
    resp = await fetch("/api/submit-exam", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        action: "verify_session",
        exam_id,
        access_code: String(access_code || "").trim()
      })
    });
  } catch {
    throw new Error("Không thể kết nối máy chủ để kiểm tra ca thi. Kiểm tra mạng và thử lại.");
  }

  if (resp.status === 404 && import.meta.env.DEV) {
    return { ok: true, local_dev: true };
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(
      data?.error || "Không thể vào phòng thi lúc này. Kiểm tra thông tin ca thi và thử lại."
    );
    err.code = data?.code || "SESSION_VERIFY_FAILED";
    throw err;
  }
  return data;
}

export async function submitExamAndGrade({
  exam_id,
  user_id,
  answers,
  duration_seconds,
  violations = [],
  violation_count = 0,
  auto_submitted_reason = null,
  access_code = ""
}) {
  assertReady();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let idToken = "";
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let resp;
  try {
    resp = await fetch("/api/submit-exam", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        exam_id,
        answers: answers || {},
        duration_seconds: Number(duration_seconds) || 0,
        violations: Array.isArray(violations) ? violations : [],
        violation_count:
          Number(violation_count) || (Array.isArray(violations) ? violations.length : 0),
        auto_submitted_reason: auto_submitted_reason || null,
        access_code: String(access_code || "").trim()
      })
    });
  } catch {
    throw new Error(
      "Chưa gửi được bài làm do kết nối gián đoạn. Câu trả lời đã được lưu nháp; kiểm tra mạng và bấm Nộp bài lại."
    );
  }

  // Only allow local fallback in local `vite dev` when serverless API route is absent (404)
  if (resp.status === 404 && import.meta.env.DEV) {
    const [{ exam, questions }, profile] = await Promise.all([
      getExamWithAnswers(exam_id),
      fetchUserProfile(user_id || currentUser.uid).catch(() => null)
    ]);
    const baseGraded = gradeQuestionsGdpt2018Server(questions, answers || {});
    const safeViolationList = Array.isArray(violations) ? violations : [];
    const safeViolationCount = Math.max(
      Number(violation_count) || 0,
      safeViolationList.length
    );
    const graded = applyViolationDisqualification(baseGraded, {
      exam,
      violationCount: safeViolationCount,
      autoSubmittedReason: auto_submitted_reason || null
    });
    const { answers_locked, review: publicReview } = redactReviewIfLocked(graded.review, exam);
    const subRef = await addDoc(collection(db, "submissions"), {
      exam_id,
      title: exam.title || "",
      subject: exam.subject || "",
      grade_level: exam.grade_level || "12",
      user_id: user_id || currentUser.uid,
      student_name: profile?.full_name || null,
      student_username: profile?.username || null,
      student_class: normalizeClassCode(profile?.class_name || "") || null,
      answers: answers || {},
      duration_seconds: Number(duration_seconds) || 0,
      violations: safeViolationList,
      violation_count: safeViolationCount,
      auto_submitted_reason: graded.auto_submitted_reason,
      disqualified: Boolean(graded.disqualified),
      original_score: graded.original_score ?? graded.score,
      penalty_percent: Number(graded.penalty_percent) || 0,
      score: graded.score,
      raw_earned: graded.raw_earned,
      raw_max: graded.raw_max,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      graded_by: "local_dev",
      answers_locked,
      show_answers_mode: exam.show_answers_mode || "immediately",
      exam_end_at: exam.end_at || null,
      breakdown: graded.breakdown,
      review: publicReview,
      created_at: serverTimestamp()
    });
    await deleteExamDraft(exam_id, user_id || currentUser.uid);
    return {
      id: subRef.id,
      score: graded.score,
      original_score: graded.original_score ?? graded.score,
      penalty_percent: Number(graded.penalty_percent) || 0,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      disqualified: Boolean(graded.disqualified),
      auto_submitted_reason: graded.auto_submitted_reason,
      answers_locked,
      show_answers_mode: exam.show_answers_mode || "immediately",
      exam_end_at: exam.end_at || null
    };
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
    }
    throw new Error(
      data?.error ||
        "Chưa gửi được bài làm do kết nối gián đoạn. Câu trả lời đã được lưu nháp; kiểm tra mạng và bấm Nộp bài lại."
    );
  }

  return data;
}

export async function listMySubmissions(userId) {
  assertReady();
  const q = query(collection(db, "submissions"), where("user_id", "==", userId));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        created_at: toIsoDate(data.created_at)
      };
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function getSubmissionReview(submissionId) {
  assertReady();
  const snap = await getDoc(doc(db, "submissions", submissionId));
  if (!snap.exists()) throw new Error("Không tìm thấy bài làm.");
  const data = snap.data();
  const result = {
    id: snap.id,
    ...data,
    created_at: toIsoDate(data.created_at)
  };

  // If answers were locked at submission time, ask server whether they are now unlocked
  if (result.answers_locked && auth?.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      const resp = await fetch(
        `/api/submit-exam?submission_id=${encodeURIComponent(submissionId)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${idToken}` }
        }
      );
      if (resp.ok) {
        const srv = await resp.json().catch(() => null);
        if (srv && typeof srv.answers_locked === "boolean") {
          result.answers_locked = srv.answers_locked;
          if (Array.isArray(srv.review)) {
            result.review = srv.review;
          }
        }
      }
    } catch {
      // Keep Firestore snapshot if server is unreachable
    }
  }

  return result;
}

export async function getExamResultsAndStats(examId, { allowedSubjects = null } = {}) {
  assertReady();
  const examSnap = await getDoc(doc(db, "exams", examId));
  if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");

  const examData = { id: examSnap.id, ...examSnap.data() };
  const examSubject = String(examData.subject || "").trim();
  if (Array.isArray(allowedSubjects) && !allowedSubjects.includes(examSubject)) {
    throw createForbiddenSubjectError(examSubject);
  }

  const subQuery =
    Array.isArray(allowedSubjects) && examSubject
      ? query(
          collection(db, "submissions"),
          where("exam_id", "==", examId),
          where("subject", "==", examSubject)
        )
      : query(collection(db, "submissions"), where("exam_id", "==", examId));

  const snap = await getDocs(subQuery);
  const list = snap.docs
    .map((d) => ({
      id: d.id,
      submission_id: d.id,
      ...d.data(),
      created_at: toIsoDate(d.data().created_at)
    }))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const total = list.length;
  const scores = list.map((s) => Number(s.score) || 0);
  const avg = total > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / total) * 100) / 100 : 0;
  const max = total > 0 ? Math.max(...scores) : 0;
  const min = total > 0 ? Math.min(...scores) : 0;

  return {
    exam: examData,
    stats: {
      total_submissions: total,
      avg_score: avg,
      max_score: max,
      min_score: min
    },
    submissions: list
  };
}

export async function listExamViolations(examId, { allowedSubjects = null } = {}) {
  assertReady();
  let subQuery = query(collection(db, "submissions"), where("exam_id", "==", examId));
  if (Array.isArray(allowedSubjects)) {
    const examSnap = await getDoc(doc(db, "exams", examId));
    if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");
    const examSubject = String(examSnap.data()?.subject || "").trim();
    if (!allowedSubjects.includes(examSubject)) {
      throw createForbiddenSubjectError(examSubject);
    }
    if (examSubject) {
      subQuery = query(
        collection(db, "submissions"),
        where("exam_id", "==", examId),
        where("subject", "==", examSubject)
      );
    }
  }
  const snap = await getDocs(subQuery);
  return snap.docs
    .map((d) => ({
      id: d.id,
      ...d.data(),
      created_at: toIsoDate(d.data().created_at)
    }))
    .filter((s) => Number(s.violation_count) > 0 || (Array.isArray(s.violations) && s.violations.length > 0))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function listAllViolations() {
  assertReady();
  const snap = await getDocs(collection(db, "submissions"));
  return snap.docs
    .map((d) => ({
      id: d.id,
      ...d.data(),
      created_at: toIsoDate(d.data().created_at)
    }))
    .filter((s) => Number(s.violation_count) > 0 || (Array.isArray(s.violations) && s.violations.length > 0))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export function subscribeSubmissionsForAnalytics({
  allowedSubjects = null,
  onData,
  onError
} = {}) {
  try {
    assertReady();
  } catch (err) {
    if (typeof onError === "function") onError(err);
    return () => {};
  }

  let targetQuery;
  if (Array.isArray(allowedSubjects)) {
    const cleanSubjects = Array.from(
      new Set(allowedSubjects.map((s) => String(s || "").trim()).filter(Boolean))
    );
    if (cleanSubjects.length === 0) {
      if (typeof onData === "function") onData([]);
      return () => {};
    }
    // Single-field `in` filter matching firestore.rules `canTeacherAccessSubject`;
    // sort by created_at on client to avoid requiring a Firestore composite index.
    targetQuery = query(
      collection(db, "submissions"),
      where("subject", "in", cleanSubjects.slice(0, 10))
    );
  } else {
    targetQuery = collection(db, "submissions");
  }

  return onSnapshot(
    targetQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            ...data,
            created_at: toIsoDate(data.created_at)
          };
        })
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      if (typeof onData === "function") onData(list);
    },
    (err) => {
      if (typeof onError === "function") onError(err);
    }
  );
}

export async function regradeExamSubmissions(examId, { allowedSubjects = null } = {}) {
  assertReady();
  const { exam, questions } = await getExamWithAnswers(examId, { allowedSubjects });
  const examSubject = String(exam?.subject || "").trim();
  const q =
    Array.isArray(allowedSubjects) && examSubject
      ? query(
          collection(db, "submissions"),
          where("exam_id", "==", examId),
          where("subject", "==", examSubject)
        )
      : query(collection(db, "submissions"), where("exam_id", "==", examId));
  const snap = await getDocs(q);

  // Keep each writeBatch <= 200 operations (locked submissions take 2 writes each)
  const MAX_WRITES_PER_BATCH = 200;
  let batch = writeBatch(db);
  let opsInBatch = 0;

  for (const d of snap.docs) {
    const data = d.data();
    const graded = gradeQuestionsGdpt2018Server(questions, data.answers || {});
    const { answers_locked, review: publicReview } = data.answers_locked
      ? redactReviewIfLocked(graded.review, exam)
      : { answers_locked: false, review: graded.review };

    const neededOps = answers_locked ? 2 : 1;
    if (opsInBatch + neededOps > MAX_WRITES_PER_BATCH) {
      await batch.commit();
      batch = writeBatch(db);
      opsInBatch = 0;
    }

    batch.update(d.ref, {
      score: graded.score,
      raw_earned: graded.raw_earned,
      raw_max: graded.raw_max,
      correct_count: graded.correct_count,
      total_questions: graded.total_questions,
      answers_locked,
      breakdown: graded.breakdown,
      review: publicReview,
      regraded_at: serverTimestamp()
    });
    opsInBatch += 1;

    if (answers_locked) {
      batch.set(doc(db, "submissions", d.id, "private_review", "detail"), {
        review: graded.review,
        updated_at: serverTimestamp()
      });
      opsInBatch += 1;
    }
  }

  if (opsInBatch > 0) {
    await batch.commit();
  }
}

// --- 6. SECURITY HEALTH CHECK & LEGACY DATA MIGRATION (ADMIN ONLY) ---

export async function getExamSecurityStatus() {
  try {
    const headers = {};
    const currentUser = auth?.currentUser;
    if (currentUser) {
      try {
        const idToken = await currentUser.getIdToken();
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
      } catch {
        // Ignore token lookup error; endpoint will return minimal health status
      }
    }
    const resp = await fetch("/api/submit-exam", { method: "GET", headers });
    if (!resp.ok) {
      return {
        ok: false,
        serverGradingReady: false,
        aiParserReady: false,
        unreachable: true
      };
    }
    const data = await resp.json().catch(() => ({}));
    return {
      ok: Boolean(data?.ok),
      serverGradingReady: Boolean(data?.serverGradingReady),
      aiParserReady: Boolean(data?.aiParserReady),
      unreachable: false
    };
  } catch {
    return {
      ok: false,
      serverGradingReady: false,
      aiParserReady: false,
      unreachable: true
    };
  }
}

function hasLegacySecretFields(qData) {
  if (!qData || typeof qData !== "object") return false;
  if (
    "short_answer" in qData ||
    "explanation" in qData ||
    "imageNote" in qData ||
    "image_note" in qData
  ) {
    return true;
  }
  if (Array.isArray(qData.options)) {
    return qData.options.some((o) => o && typeof o === "object" && "is_correct" in o);
  }
  return false;
}

export async function migrateLegacyExamSecurity() {
  assertReady();
  let migratedUsers = 0;
  let migratedExams = 0;
  let migratedQuestions = 0;

  // 1. Backfill `usernames/{usernameLower}` for existing users
  const usersSnap = await getDocs(collection(db, "users"));
  const userDocs = usersSnap.docs;
  const userWrites = [];

  for (const uDoc of userDocs) {
    const data = uDoc.data() || {};
    const username = String(data.username || "").trim();
    const email = String(data.email || "").trim();
    if (!username || !email) continue;
    const key = username.toLowerCase();
    const mapSnap = await getDoc(doc(db, "usernames", key));
    if (!mapSnap.exists()) {
      userWrites.push({
        ref: doc(db, "usernames", key),
        payload: {
          uid: data.uid || uDoc.id,
          username,
          email,
          created_at: serverTimestamp()
        }
      });
    }
  }

  for (let i = 0; i < userWrites.length; i += 400) {
    const batch = writeBatch(db);
    userWrites.slice(i, i + 400).forEach((item) => batch.set(item.ref, item.payload));
    await batch.commit();
    migratedUsers += userWrites.slice(i, i + 400).length;
  }

  // 2. Split legacy `exams/{examId}/questions` -> clean `questions` + secret `answer_keys`
  const examsSnap = await getDocs(collection(db, "exams"));
  for (const examDoc of examsSnap.docs) {
    const examId = examDoc.id;
    const [qSnap, kSnap] = await Promise.all([
      getDocs(collection(db, "exams", examId, "questions")),
      getDocs(collection(db, "exams", examId, "answer_keys"))
    ]);

    const existingKeys = new Map();
    kSnap.docs.forEach((d) => existingKeys.set(d.id, d.data()));

    const ops = [];
    for (const qDoc of qSnap.docs) {
      const qData = qDoc.data() || {};
      const hasKeyDoc = existingKeys.has(qDoc.id);
      const hasLegacySecrets = hasLegacySecretFields(qData);

      if (!hasKeyDoc || hasLegacySecrets) {
        const mergedKey = hasKeyDoc
          ? existingKeys.get(qDoc.id)
          : extractAnswerKeyFromQuestion(qData, qDoc.id);
        const cleanPublic = stripQuestionToPublic(qData, qDoc.id);
        if (qData.created_at) {
          cleanPublic.created_at = qData.created_at;
        }
        cleanPublic.updated_at = serverTimestamp();

        ops.push({
          qRef: qDoc.ref,
          qPayload: cleanPublic,
          kRef: doc(db, "exams", examId, "answer_keys", qDoc.id),
          kPayload: {
            ...mergedKey,
            updated_at: serverTimestamp()
          }
        });
      }
    }

    if (ops.length > 0) {
      for (let i = 0; i < ops.length; i += 200) {
        const batch = writeBatch(db);
        ops.slice(i, i + 200).forEach((op) => {
          batch.set(op.kRef, op.kPayload);
          batch.set(op.qRef, op.qPayload);
        });
        await batch.commit();
      }
      migratedExams += 1;
      migratedQuestions += ops.length;
    }
  }

  return {
    totalUsers: userDocs.length,
    migratedUsers,
    totalExams: examsSnap.size,
    migratedExams,
    migratedQuestions
  };
}

// --- 7. WHITE-LABEL SCHOOL PROFILE SETTINGS ---

export async function getSchoolProfileSettings() {
  assertReady();
  const snap = await getDoc(doc(db, "settings", "school_profile"));
  if (!snap.exists()) return null;
  return snap.data();
}

export async function saveSchoolProfileSettings(payload) {
  assertReady();
  const rawClasses = Array.isArray(payload?.classList) ? payload.classList : [];
  const seen = new Set();
  const classList = [];
  for (const item of rawClasses) {
    const clean = String(item ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase()
      .slice(0, 32);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    classList.push(clean);
    if (classList.length >= 200) break;
  }

  const hueNum = Number(payload?.accentHue);
  const safeHue = Number.isFinite(hueNum) ? Math.max(0, Math.min(360, Math.round(hueNum))) : 258;

  const docData = {
    schoolName: String(payload?.schoolName || "").trim().slice(0, 160),
    shortName: String(payload?.shortName || "").trim().slice(0, 60),
    logoUrl: String(payload?.logoUrl || "").trim().slice(0, 2048),
    accentHue: safeHue,
    academicYear: String(payload?.academicYear || "").trim().slice(0, 40),
    supportContact: String(payload?.supportContact || "").trim().slice(0, 200),
    allowSelfRegister: Boolean(payload?.allowSelfRegister),
    classList,
    updated_at: serverTimestamp()
  };

  await setDoc(doc(db, "settings", "school_profile"), docData, { merge: true });
  return docData;
}

const ALLOWED_LOGO_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml"
]);

export async function uploadBrandLogoToStorage(file) {
  assertReady();
  if (!file) {
    throw new Error("Chọn tệp ảnh logo trước khi tải lên.");
  }
  const mime = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  const validExt = /\.(png|jpe?g|webp|svg)$/i.test(name);
  if (!ALLOWED_LOGO_TYPES.has(mime) && !validExt) {
    throw new Error("Định dạng ảnh chưa hỗ trợ. Chọn tệp PNG, JPG, WEBP hoặc SVG.");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("Tệp logo vượt giới hạn 2 MB. Nén nhỏ ảnh hoặc chọn tệp SVG/PNG gọn hơn.");
  }

  let ext = "png";
  if (mime === "image/svg+xml" || name.endsWith(".svg")) ext = "svg";
  else if (mime === "image/webp" || name.endsWith(".webp")) ext = "webp";
  else if (mime === "image/jpeg" || /\.jpe?g$/i.test(name)) ext = "jpg";

  const contentType =
    mime && ALLOWED_LOGO_TYPES.has(mime)
      ? mime
      : ext === "svg"
        ? "image/svg+xml"
        : ext === "webp"
          ? "image/webp"
          : ext === "jpg"
            ? "image/jpeg"
            : "image/png";

  try {
    return await uploadImageViaApiOrStorage(file, {
      folder: "brand-assets",
      filename: `logo_${Date.now()}`,
      contentType
    });
  } catch (err) {
    throw new Error(formatStorageError(err));
  }
}

// =====================================================================
// TEACHER INVITE CODES (Admin-only CRUD) & TEACHER SELF-REGISTRATION
// =====================================================================

async function getCurrentIdTokenOrThrow() {
  assertReady();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }
  try {
    return await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }
}

export async function listTeacherInvites() {
  const idToken = await getCurrentIdTokenOrThrow();
  const resp = await fetch("/api/teacher-invites", {
    method: "GET",
    headers: { Authorization: `Bearer ${idToken}` }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể tải danh sách mã mời giáo viên.");
  }
  return Array.isArray(data.invites) ? data.invites : [];
}

export async function createTeacherInvite({ school_name, code = "", max_uses = 0, expires_at = "" }) {
  const idToken = await getCurrentIdTokenOrThrow();
  const resp = await fetch("/api/teacher-invites", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      school_name,
      code,
      max_uses,
      expires_at: expires_at || null
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể tạo mã mời giáo viên.");
  }
  return data.invite;
}

export async function updateTeacherInvite({ code, active, school_name, max_uses, expires_at }) {
  const idToken = await getCurrentIdTokenOrThrow();
  const resp = await fetch("/api/teacher-invites", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ code, active, school_name, max_uses, expires_at })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể cập nhật trạng thái mã mời.");
  }
  return data.invite;
}

export async function deleteTeacherInvite(code) {
  const idToken = await getCurrentIdTokenOrThrow();
  const resp = await fetch(`/api/teacher-invites?code=${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${idToken}` }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể xóa mã mời giáo viên.");
  }
  return data;
}

export async function registerTeacherWithInvite({
  full_name,
  subject,
  username,
  email,
  password,
  invite_code
}) {
  let resp;
  try {
    resp = await fetch("/api/register-teacher", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name,
        subject,
        username,
        email,
        password,
        invite_code
      })
    });
  } catch {
    throw new Error("Không kết nối được tới máy chủ đăng ký. Kiểm tra mạng và thử lại.");
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || "Không thể đăng ký tài khoản giáo viên. Kiểm tra lại mã mời.");
  }
  return data;
}
