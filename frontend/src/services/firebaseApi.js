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
  writeBatch,
  serverTimestamp
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { auth, db, storage, getSecondaryAuth, isFirebaseConfigured } from "../firebase";
import { sanitizeShortAnswer } from "../constants/thpt2018";

function assertReady() {
  if (!isFirebaseConfigured || !auth || !db || !storage) {
    throw new Error(
      "Chưa cấu hình Firebase SDK. Vui lòng điền các khóa VITE_FIREBASE_* vào tệp frontend/.env."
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
    return "Sai tài khoản hoặc mật khẩu, vui lòng kiểm tra lại.";
  }
  if (code === "auth/email-already-in-use") {
    return "Email hoặc tên đăng nhập này đã được đăng ký.";
  }
  if (code === "auth/weak-password") {
    return "Mật khẩu cần tối thiểu 6 ký tự.";
  }
  if (code === "auth/too-many-requests") {
    return "Thử đăng nhập quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.";
  }
  return err?.message || "Đã xảy ra lỗi kết nối Firebase.";
}

// --- 1. FIREBASE AUTHENTICATION & USERS ---

export async function resolveEmailFromIdentifier(identifier) {
  assertReady();
  const clean = String(identifier || "").trim();
  if (!clean) throw new Error("Vui lòng nhập tên đăng nhập hoặc email.");
  if (clean.includes("@")) return clean;

  const q = query(collection(db, "users"), where("username", "==", clean));
  const snap = await getDocs(q);
  if (!snap.empty) {
    const data = snap.docs[0].data();
    if (data?.email) return data.email;
  }
  return `${clean.toLowerCase()}@thpt.local`;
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
      profile = {
        id: cred.user.uid,
        uid: cred.user.uid,
        username: cred.user.email?.split("@")[0] || "user",
        email: cred.user.email || "",
        full_name: cred.user.displayName || "",
        class_name: "",
        roles: ["student"]
      };
      await setDoc(doc(db, "users", cred.user.uid), {
        ...profile,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp()
      });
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
  role = "student",
  invite_code = ""
}) {
  assertReady();
  const cleanUser = String(username || "").trim();
  const cleanEmail = String(email || "").trim() || `${cleanUser.toLowerCase()}@thpt.local`;

  if (!cleanUser || !password || !full_name) {
    throw new Error("Vui lòng điền đầy đủ họ tên, tên đăng nhập và mật khẩu.");
  }

  let finalRole = "student";
  if (role === "teacher") {
    const expectedCode = import.meta.env.VITE_TEACHER_INVITE_CODE || "GVTHPT2026";
    if (String(invite_code || "").trim() !== expectedCode) {
      throw new Error("Mã mời Giáo viên không hợp lệ.");
    }
    finalRole = "teacher";
  }

  const dupSnap = await getDocs(query(collection(db, "users"), where("username", "==", cleanUser)));
  if (!dupSnap.empty) {
    throw new Error("Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.");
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
      roles: [finalRole],
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    };
    await setDoc(doc(db, "users", cred.user.uid), profile);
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
      throw new Error("Tài khoản này chưa gắn email thật. Vui lòng liên hệ Admin để đặt lại mật khẩu.");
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

export async function listAllUsers() {
  assertReady();
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => ({
      id: d.id,
      ...d.data(),
      roles: Array.isArray(d.data().roles) ? d.data().roles : ["student"],
      created_at: toIsoDate(d.data().created_at)
    }))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function adminCreateUser({ role, full_name, class_name, username, email, password }) {
  assertReady();
  const cleanUser = String(username || "").trim();
  const cleanEmail = String(email || "").trim() || `${cleanUser.toLowerCase()}@thpt.local`;

  const dupSnap = await getDocs(query(collection(db, "users"), where("username", "==", cleanUser)));
  if (!dupSnap.empty) {
    throw new Error("Tên đăng nhập đã tồn tại.");
  }

  const secAuth = getSecondaryAuth();
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, cleanEmail, password);
    const uid = cred.user.uid;
    await setDoc(doc(db, "users", uid), {
      id: uid,
      uid,
      username: cleanUser,
      email: cleanEmail,
      full_name: String(full_name || "").trim(),
      class_name: String(class_name || "").trim(),
      roles: [role === "teacher" || role === "admin" ? role : "student"],
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });
    await signOut(secAuth);
    return uid;
  } catch (err) {
    throw new Error(formatAuthError(err));
  }
}

export async function adminUpdateUserRole(uid, newRole) {
  assertReady();
  await updateDoc(doc(db, "users", uid), {
    roles: [newRole],
    updated_at: serverTimestamp()
  });
}

export async function adminDeleteUser(uid) {
  assertReady();
  await deleteDoc(doc(db, "users", uid));
}

// --- 2. EXAMS & QUESTIONS (FIRESTORE) ---

export async function listExams() {
  assertReady();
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
  const docRef = await addDoc(collection(db, "exams"), {
    title: String(payload.title || "").trim(),
    subject: payload.subject || "Toán",
    grade_level: String(payload.grade_level || "12"),
    duration: Number(payload.duration) || 50,
    anti_cheat_enabled: Boolean(payload.anti_cheat_enabled),
    max_violations: Number(payload.max_violations) || 3,
    created_by: payload.created_by || auth.currentUser?.uid || "",
    mc_count: 0,
    tf_count: 0,
    sa_count: 0,
    question_count: 0,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });
  return { id: docRef.id };
}

export async function addQuestionsBatchToExam(examId, questions) {
  assertReady();
  const batch = writeBatch(db);
  const qCol = collection(db, "exams", examId, "questions");

  const existingSnap = await getDocs(qCol);
  let order = existingSnap.size;
  const allForCount = existingSnap.docs.map((d) => d.data());

  for (const rawQ of questions || []) {
    order += 1;
    const qRef = doc(qCol);
    const qType = rawQ.question_type || "multiple_choice";
    const opts = Array.isArray(rawQ.options)
      ? rawQ.options.map((o, idx) => ({
          id: o.id || `${qRef.id}_opt_${o.code || idx}`,
          code: o.code || String.fromCharCode(65 + idx),
          text: o.text || "",
          is_correct: Boolean(o.is_correct)
        }))
      : [];
    const svg = rawQ.svgCode ?? rawQ.svg_code ?? null;
    const img = rawQ.imageUrl ?? rawQ.image_url ?? null;
    const note = rawQ.imageNote ?? rawQ.image_note ?? null;

    const item = {
      passage: rawQ.passage ? String(rawQ.passage).trim() : null,
      text: String(rawQ.text || "").trim(),
      question_type: qType,
      points: qType === "true_false" ? 1.0 : qType === "short_answer" ? 0.5 : 0.25,
      order_index: order,
      options: opts,
      short_answer: qType === "short_answer" ? sanitizeShortAnswer(rawQ.short_answer || "") : null,
      explanation: rawQ.explanation ?? null,
      svgCode: svg,
      svg_code: svg,
      imageUrl: img,
      image_url: img,
      imageNote: note,
      image_note: note,
      created_at: serverTimestamp()
    };
    batch.set(qRef, item);
    allForCount.push(item);
  }

  const counts = countParts(allForCount);
  batch.update(doc(db, "exams", examId), {
    ...counts,
    updated_at: serverTimestamp()
  });

  await batch.commit();
}

export async function getExamForStudent(examId) {
  assertReady();
  const examSnap = await getDoc(doc(db, "exams", examId));
  if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");

  const qSnap = await getDocs(
    query(collection(db, "exams", examId, "questions"), orderBy("order_index", "asc"))
  );
  const questions = qSnap.docs.map((d) => {
    const q = normalizeQuestionDoc(d.id, d.data());
    return {
      id: q.id,
      passage: q.passage,
      text: q.text,
      question_type: q.question_type,
      points: q.points,
      order_index: q.order_index,
      svgCode: q.svgCode,
      imageUrl: q.imageUrl,
      image_url: q.imageUrl,
      options: q.options.map((o) => ({
        id: o.id,
        code: o.code,
        text: o.text
      }))
    };
  });

  return {
    exam: { id: examSnap.id, ...examSnap.data() },
    questions
  };
}

export async function getExamWithAnswers(examId) {
  assertReady();
  const examSnap = await getDoc(doc(db, "exams", examId));
  if (!examSnap.exists()) throw new Error("Không tìm thấy đề thi.");

  const qSnap = await getDocs(
    query(collection(db, "exams", examId, "questions"), orderBy("order_index", "asc"))
  );
  const questions = qSnap.docs.map((d) => normalizeQuestionDoc(d.id, d.data()));
  return {
    exam: { id: examSnap.id, ...examSnap.data() },
    questions
  };
}

export async function updateExamQuestionField(examId, qId, patch) {
  assertReady();
  await updateDoc(doc(db, "exams", examId, "questions", qId), {
    ...patch,
    updated_at: serverTimestamp()
  });
}

export async function updateExamOptionText(examId, qId, optId, newText) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const snap = await getDoc(qRef);
  if (!snap.exists()) return;
  const options = (snap.data().options || []).map((o) =>
    o.id === optId ? { ...o, text: newText } : o
  );
  await updateDoc(qRef, { options, updated_at: serverTimestamp() });
}

export async function setExamCorrectOption(examId, qId, optId) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const snap = await getDoc(qRef);
  if (!snap.exists()) return;
  const options = (snap.data().options || []).map((o) => ({
    ...o,
    is_correct: o.id === optId
  }));
  await updateDoc(qRef, { options, updated_at: serverTimestamp() });
}

export async function setExamTrueFalseOption(examId, qId, optId, isCorrect) {
  assertReady();
  const qRef = doc(db, "exams", examId, "questions", qId);
  const snap = await getDoc(qRef);
  if (!snap.exists()) return;
  const options = (snap.data().options || []).map((o) =>
    o.id === optId ? { ...o, is_correct: Boolean(isCorrect) } : o
  );
  await updateDoc(qRef, { options, updated_at: serverTimestamp() });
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

export async function deleteExam(examId) {
  assertReady();
  const qSnap = await getDocs(collection(db, "exams", examId, "questions"));
  const batch = writeBatch(db);
  qSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, "exams", examId));
  await batch.commit();
}

// --- 3. FIREBASE STORAGE: UPLOAD HÌNH ẢNH (CTRL + V HOẶC CHỌN FILE) ---

export async function uploadQuestionImageToStorage(examId, qId, file) {
  assertReady();
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Tệp không phải định dạng ảnh hợp lệ.");
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("Ảnh quá lớn (tối đa 4MB).");
  }
  const ext = (file.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "");
  const storageRef = ref(storage, `exam-images/${examId}/${qId}_${Date.now()}.${ext}`);
  await uploadBytes(storageRef, file, { contentType: file.type });
  const downloadUrl = await getDownloadURL(storageRef);

  await updateDoc(doc(db, "exams", examId, "questions", qId), {
    imageUrl: downloadUrl,
    image_url: downloadUrl,
    updated_at: serverTimestamp()
  });
  return downloadUrl;
}

export async function uploadBankImageToStorage(file) {
  assertReady();
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Tệp không phải định dạng ảnh hợp lệ.");
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("Ảnh quá lớn (tối đa 4MB).");
  }
  const ext = (file.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "");
  const uid = auth.currentUser?.uid || "anonymous";
  const storageRef = ref(storage, `bank-images/${uid}_${Date.now()}.${ext}`);
  await uploadBytes(storageRef, file, { contentType: file.type });
  return getDownloadURL(storageRef);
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

export async function listBankSubjects() {
  assertReady();
  const snap = await getDocs(collection(db, "question_banks"));
  const set = new Set();
  snap.docs.forEach((d) => {
    const sub = d.data()?.subject;
    if (sub) set.add(sub);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
}

export async function listBankBySubject(subject) {
  assertReady();
  const q = query(collection(db, "question_banks"), where("subject", "==", subject));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...normalizeQuestionDoc(d.id, d.data()),
    subject: d.data().subject,
    grade_level: d.data().grade_level || "12"
  }));
}

export async function createBankQuestion(payload) {
  assertReady();
  const qType = payload.question_type || "multiple_choice";
  const svg = payload.svgCode ?? payload.svg_code ?? null;
  const img = payload.imageUrl ?? payload.image_url ?? null;
  const note = payload.imageNote ?? payload.image_note ?? null;
  const docRef = await addDoc(collection(db, "question_banks"), {
    subject: payload.subject,
    grade_level: String(payload.grade_level || "12"),
    question_type: qType,
    passage: payload.passage ? String(payload.passage).trim() : null,
    text: String(payload.text || "").trim(),
    options: Array.isArray(payload.options) ? payload.options : [],
    short_answer: qType === "short_answer" ? sanitizeShortAnswer(payload.short_answer || "") : null,
    explanation: payload.explanation ?? null,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img,
    imageNote: note,
    image_note: note,
    created_by: auth.currentUser?.uid || "",
    created_at: serverTimestamp()
  });
  return docRef.id;
}

export async function createBankQuestionsBatch(subject, gradeLevel, questions) {
  assertReady();
  const batch = writeBatch(db);
  for (const rawQ of questions || []) {
    const refDoc = doc(collection(db, "question_banks"));
    const qType = rawQ.question_type || "multiple_choice";
    const svg = rawQ.svgCode ?? rawQ.svg_code ?? null;
    const img = rawQ.imageUrl ?? rawQ.image_url ?? null;
    const note = rawQ.imageNote ?? rawQ.image_note ?? null;
    batch.set(refDoc, {
      subject,
      grade_level: String(gradeLevel || "12"),
      question_type: qType,
      passage: rawQ.passage ? String(rawQ.passage).trim() : null,
      text: String(rawQ.text || "").trim(),
      options: Array.isArray(rawQ.options) ? rawQ.options : [],
      short_answer: qType === "short_answer" ? sanitizeShortAnswer(rawQ.short_answer || "") : null,
      explanation: rawQ.explanation ?? null,
      svgCode: svg,
      svg_code: svg,
      imageUrl: img,
      image_url: img,
      imageNote: note,
      image_note: note,
      created_by: auth.currentUser?.uid || "",
      created_at: serverTimestamp()
    });
  }
  await batch.commit();
}

export async function updateBankQuestion(bankId, payload) {
  assertReady();
  const qType = payload.question_type || "multiple_choice";
  const svg = payload.svgCode ?? payload.svg_code ?? null;
  const img = payload.imageUrl ?? payload.image_url ?? null;
  const note = payload.imageNote ?? payload.image_note ?? null;
  await updateDoc(doc(db, "question_banks", bankId), {
    subject: payload.subject,
    grade_level: String(payload.grade_level || "12"),
    question_type: qType,
    passage: payload.passage ? String(payload.passage).trim() : null,
    text: String(payload.text || "").trim(),
    options: Array.isArray(payload.options) ? payload.options : [],
    short_answer: qType === "short_answer" ? sanitizeShortAnswer(payload.short_answer || "") : null,
    explanation: payload.explanation ?? null,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img,
    imageNote: note,
    image_note: note,
    updated_at: serverTimestamp()
  });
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
  const TF_POINTS = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1.0 };
  let rawEarned = 0;
  let rawMax = 0;

  const breakdown = {
    multiple_choice: { earned: 0, max: 0, count: 0 },
    true_false: { earned: 0, max: 0, count: 0 },
    short_answer: { earned: 0, max: 0, count: 0 }
  };

  const review = questions.map((q) => {
    const qType = q.question_type || "multiple_choice";
    const ans = answers ? answers[q.id] : undefined;
    let earned = 0;
    let maxPts = 0.25;
    let isCorrect = false;
    let correctCount = 0;

    if (qType === "multiple_choice") {
      maxPts = 0.25;
      const correctOpt = (q.options || []).find((o) => o.is_correct);
      isCorrect = Boolean(correctOpt && ans && String(ans) === String(correctOpt.id));
      earned = isCorrect ? 0.25 : 0;
    } else if (qType === "true_false") {
      maxPts = 1.0;
      const stuMap = ans && typeof ans === "object" ? ans : {};
      (q.options || []).forEach((opt) => {
        if (typeof stuMap[opt.id] === "boolean" && stuMap[opt.id] === Boolean(opt.is_correct)) {
          correctCount++;
        }
      });
      earned = TF_POINTS[correctCount] ?? 0;
      isCorrect = correctCount === 4;
    } else {
      maxPts = 0.5;
      const stuNorm = sanitizeShortAnswer(String(ans || "")).replace(",", ".");
      const keyNorm = sanitizeShortAnswer(String(q.short_answer || "")).replace(",", ".");
      isCorrect = Boolean(stuNorm && keyNorm && stuNorm === keyNorm);
      earned = isCorrect ? 0.5 : 0;
    }

    rawEarned += earned;
    rawMax += maxPts;
    breakdown[qType].earned += earned;
    breakdown[qType].max += maxPts;
    breakdown[qType].count += 1;

    return {
      ...q,
      student_answer: ans ?? null,
      earned_points: earned,
      max_points: maxPts,
      is_correct: isCorrect,
      correct_sub_count: correctCount
    };
  });

  const score = rawMax > 0 ? Math.round((rawEarned / rawMax) * 10 * 100) / 100 : 0;
  return {
    score,
    raw_earned: Math.round(rawEarned * 100) / 100,
    raw_max: Math.round(rawMax * 100) / 100,
    breakdown,
    review
  };
}

export async function submitExamAndGrade({
  exam_id,
  user_id,
  answers,
  duration_seconds,
  violations = [],
  violation_count = 0,
  auto_submitted_reason = null
}) {
  assertReady();
  const { exam, questions } = await getExamWithAnswers(exam_id);
  const graded = gradeQuestionsGdpt2018(questions, answers || {});

  const subRef = await addDoc(collection(db, "submissions"), {
    exam_id,
    title: exam.title || "",
    subject: exam.subject || "",
    grade_level: exam.grade_level || "12",
    user_id,
    answers: answers || {},
    duration_seconds: Number(duration_seconds) || 0,
    violations: Array.isArray(violations) ? violations : [],
    violation_count: Number(violation_count) || (Array.isArray(violations) ? violations.length : 0),
    auto_submitted_reason: auto_submitted_reason || null,
    score: graded.score,
    raw_earned: graded.raw_earned,
    raw_max: graded.raw_max,
    breakdown: graded.breakdown,
    review: graded.review,
    created_at: serverTimestamp()
  });

  await deleteExamDraft(exam_id, user_id);
  return { id: subRef.id, score: graded.score };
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
  return {
    id: snap.id,
    ...data,
    created_at: toIsoDate(data.created_at)
  };
}

export async function getExamResultsAndStats(examId) {
  assertReady();
  const q = query(collection(db, "submissions"), where("exam_id", "==", examId));
  const snap = await getDocs(q);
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
    stats: {
      total_submissions: total,
      avg_score: avg,
      max_score: max,
      min_score: min
    },
    submissions: list
  };
}

export async function listExamViolations(examId) {
  assertReady();
  const q = query(collection(db, "submissions"), where("exam_id", "==", examId));
  const snap = await getDocs(q);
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

export async function regradeExamSubmissions(examId) {
  assertReady();
  const { questions } = await getExamWithAnswers(examId);
  const q = query(collection(db, "submissions"), where("exam_id", "==", examId));
  const snap = await getDocs(q);
  const batch = writeBatch(db);
  snap.docs.forEach((d) => {
    const data = d.data();
    const graded = gradeQuestionsGdpt2018(questions, data.answers || {});
    batch.update(d.ref, {
      score: graded.score,
      raw_earned: graded.raw_earned,
      raw_max: graded.raw_max,
      breakdown: graded.breakdown,
      review: graded.review,
      regraded_at: serverTimestamp()
    });
  });
  await batch.commit();
}
