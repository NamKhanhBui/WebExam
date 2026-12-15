import { normalizeClassCode } from "./_examLogic.js";

export const UNASSIGNED_CLASS_KEY = "__UNASSIGNED__";
export const UNASSIGNED_CLASS_LABEL = "Chưa gán lớp";

export const GDPT_PART_META = [
  { key: "multiple_choice", partLabel: "Phần I", title: "Trắc nghiệm 4 lựa chọn" },
  { key: "true_false", partLabel: "Phần II", title: "Đúng / Sai 4 ý" },
  { key: "short_answer", partLabel: "Phần III", title: "Trả lời ngắn" }
];

export const SCORE_TIER_DEFS = [
  { key: "below5", label: "Dưới 5,0", tone: "danger" },
  { key: "avg", label: "5,0 – 6,4", tone: "warning" },
  { key: "fair", label: "6,5 – 7,9", tone: "neutral" },
  { key: "good", label: "8,0 – 8,9", tone: "accent" },
  { key: "excellent", label: "9,0 – 10", tone: "success" }
];

function round1(val) {
  return Math.round(val * 10) / 10;
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

function clampScore(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10, n));
}

function parseCreatedAtMs(val) {
  if (!val) return 0;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val?.toDate === "function") {
    const d = val.toDate();
    return Number.isFinite(d?.getTime?.()) ? d.getTime() : 0;
  }
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) ? ms : 0;
}

export function getHistogramBucketIndex(score) {
  const s = clampScore(score);
  if (s >= 9) return 9;
  return Math.floor(s);
}

export function getScoreTierKey(score) {
  const s = clampScore(score);
  if (s < 5.0) return "below5";
  if (s < 6.5) return "avg";
  if (s < 8.0) return "fair";
  if (s < 9.0) return "good";
  return "excellent";
}

export function resolveSubmissionMeta(sub, { examsById = {}, usersById = {} } = {}) {
  const exam = sub?.exam_id ? examsById[sub.exam_id] || null : null;
  const userInfo = sub?.user_id ? usersById[sub.user_id] || null : null;

  const rawClass =
    sub?.student_class ??
    userInfo?.className ??
    userInfo?.class_name ??
    "";
  const normalizedClass = normalizeClassCode(rawClass);
  const classKey = normalizedClass || UNASSIGNED_CLASS_KEY;
  const classLabel = normalizedClass || UNASSIGNED_CLASS_LABEL;

  const studentName =
    String(
      sub?.student_name ||
        userInfo?.fullName ||
        userInfo?.full_name ||
        sub?.student_username ||
        userInfo?.username ||
        sub?.user_id ||
        "Thí sinh"
    ).trim() || "Thí sinh";

  const studentUsername = String(
    sub?.student_username || userInfo?.username || ""
  ).trim();

  const subject = String(sub?.subject || exam?.subject || "").trim();
  const gradeLevel = String(sub?.grade_level || exam?.grade_level || "12").trim();
  const examTitle = String(sub?.title || exam?.title || sub?.exam_id || "Đề thi").trim();
  const examMode = String(sub?.exam_mode || exam?.exam_mode || "practice").trim();
  const violationCount = Math.max(
    0,
    Number(sub?.violation_count) ||
      (Array.isArray(sub?.violations) ? sub.violations.length : 0)
  );
  const createdAtMs = parseCreatedAtMs(sub?.created_at);

  return {
    ...sub,
    score: clampScore(sub?.score),
    duration_seconds: Math.max(0, Number(sub?.duration_seconds) || 0),
    violation_count: violationCount,
    auto_submitted_reason: sub?.auto_submitted_reason || null,
    resolved_class: normalizedClass,
    resolved_class_key: classKey,
    resolved_class_label: classLabel,
    resolved_student_name: studentName,
    resolved_student_username: studentUsername,
    resolved_exam_title: examTitle,
    resolved_subject: subject,
    resolved_grade_level: gradeLevel,
    resolved_exam_mode: examMode,
    created_at_ms: createdAtMs
  };
}

export function filterSubmissionsByScope(
  submissions = [],
  {
    allowedSubjects = null,
    subject = "",
    gradeLevel = "",
    examId = "",
    classCode = "",
    examMode = "",
    examsById = {},
    usersById = {}
  } = {}
) {
  const list = Array.isArray(submissions) ? submissions : [];
  if (Array.isArray(allowedSubjects) && allowedSubjects.length === 0) {
    return [];
  }
  const allowedSet = Array.isArray(allowedSubjects)
    ? new Set(allowedSubjects.map((s) => String(s || "").trim()).filter(Boolean))
    : null;
  if (allowedSet && allowedSet.size === 0) return [];

  const targetSubject = subject && subject !== "ALL" ? String(subject).trim() : "";
  const targetGrade = gradeLevel && gradeLevel !== "ALL" ? String(gradeLevel).trim() : "";
  const targetExam = examId && examId !== "ALL" ? String(examId).trim() : "";
  const targetMode = examMode && examMode !== "ALL" ? String(examMode).trim() : "";
  const targetClass =
    classCode && classCode !== "ALL"
      ? classCode === UNASSIGNED_CLASS_KEY
        ? UNASSIGNED_CLASS_KEY
        : normalizeClassCode(classCode)
      : "";

  const out = [];
  for (const raw of list) {
    const item = resolveSubmissionMeta(raw, { examsById, usersById });
    if (allowedSet && !allowedSet.has(item.resolved_subject)) continue;
    if (targetSubject && item.resolved_subject !== targetSubject) continue;
    if (targetGrade && item.resolved_grade_level !== targetGrade) continue;
    if (targetExam && item.exam_id !== targetExam) continue;
    if (targetMode && item.resolved_exam_mode !== targetMode) continue;
    if (targetClass && item.resolved_class_key !== targetClass) continue;
    out.push(item);
  }
  return out;
}

/**
 * Deduplicates submissions according to attemptMode:
 * - "best" (default): keeps 1 submission per (exam_id, user_id) with highest score;
 *   on ties, prefers shorter duration_seconds; on further ties, prefers newer created_at.
 * - "all": returns all submissions unchanged.
 */
export function deduplicateSubmissionsByMode(submissions = [], attemptMode = "best") {
  const list = Array.isArray(submissions) ? submissions : [];
  if (attemptMode === "all") return list.slice();

  const bestByPair = new Map();
  for (const sub of list) {
    const key = `${sub.exam_id || ""}::${sub.user_id || sub.id || ""}`;
    const prev = bestByPair.get(key);
    if (!prev) {
      bestByPair.set(key, sub);
      continue;
    }

    const nextScore = clampScore(sub.score);
    const prevScore = clampScore(prev.score);
    if (nextScore > prevScore) {
      bestByPair.set(key, sub);
    } else if (nextScore === prevScore) {
      const nextDur = Math.max(0, Number(sub.duration_seconds) || 0);
      const prevDur = Math.max(0, Number(prev.duration_seconds) || 0);
      if (nextDur < prevDur) {
        bestByPair.set(key, sub);
      } else if (nextDur === prevDur) {
        const nextMs = parseCreatedAtMs(sub.created_at);
        const prevMs = parseCreatedAtMs(prev.created_at);
        if (nextMs > prevMs) {
          bestByPair.set(key, sub);
        }
      }
    }
  }
  return Array.from(bestByPair.values());
}

export function computeMedian(sortedAsc) {
  const n = sortedAsc.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return round2(sortedAsc[mid]);
  return round2((sortedAsc[mid - 1] + sortedAsc[mid]) / 2);
}

export function computeScoreKpis(submissions = [], rawSubmissionCount = null) {
  const list = Array.isArray(submissions) ? submissions : [];
  const attemptCount = list.length;
  const totalRawSubmissions =
    typeof rawSubmissionCount === "number" ? rawSubmissionCount : attemptCount;

  if (attemptCount === 0) {
    return {
      uniqueStudents: 0,
      attemptCount: 0,
      totalRawSubmissions,
      average: null,
      median: null,
      stdDev: null,
      passCount: 0,
      passRate: 0,
      goodCount: 0,
      goodRate: 0,
      maxScore: null,
      minScore: null,
      violationSubmissions: 0,
      totalViolations: 0,
      autoSubmittedCount: 0
    };
  }

  const studentIds = new Set();
  const scores = [];
  let sum = 0;
  let passCount = 0;
  let goodCount = 0;
  let violationSubmissions = 0;
  let totalViolations = 0;
  let autoSubmittedCount = 0;

  for (const sub of list) {
    if (sub.user_id) studentIds.add(sub.user_id);
    const s = clampScore(sub.score);
    scores.push(s);
    sum += s;
    if (s >= 5.0) passCount += 1;
    if (s >= 8.0) goodCount += 1;

    const vCount = Math.max(
      0,
      Number(sub.violation_count) ||
        (Array.isArray(sub.violations) ? sub.violations.length : 0)
    );
    if (vCount > 0) {
      violationSubmissions += 1;
      totalViolations += vCount;
    }
    if (sub.auto_submitted_reason) {
      autoSubmittedCount += 1;
    }
  }

  scores.sort((a, b) => a - b);
  const exactMean = sum / attemptCount;
  let varianceSum = 0;
  for (const s of scores) {
    const diff = s - exactMean;
    varianceSum += diff * diff;
  }
  const stdDev = Math.sqrt(varianceSum / attemptCount);

  return {
    uniqueStudents: studentIds.size,
    attemptCount,
    totalRawSubmissions,
    average: round2(exactMean),
    median: computeMedian(scores),
    stdDev: round2(stdDev),
    passCount,
    passRate: round1((passCount / attemptCount) * 100),
    goodCount,
    goodRate: round1((goodCount / attemptCount) * 100),
    maxScore: round2(scores[scores.length - 1]),
    minScore: round2(scores[0]),
    violationSubmissions,
    totalViolations,
    autoSubmittedCount
  };
}

export function computeScoreHistogram(submissions = []) {
  const list = Array.isArray(submissions) ? submissions : [];
  const total = list.length;

  const buckets = Array.from({ length: 10 }, (_, idx) => ({
    index: idx,
    label: idx === 9 ? "[9; 10]" : `[${idx}; ${idx + 1})`,
    min: idx,
    max: idx + 1,
    inclusiveMax: idx === 9,
    count: 0,
    percent: 0
  }));

  const tierCounts = {
    below5: 0,
    avg: 0,
    fair: 0,
    good: 0,
    excellent: 0
  };

  let sum = 0;
  for (const sub of list) {
    const s = clampScore(sub.score);
    sum += s;
    buckets[getHistogramBucketIndex(s)].count += 1;
    tierCounts[getScoreTierKey(s)] += 1;
  }

  let maxBucketCount = 0;
  for (const b of buckets) {
    b.percent = total > 0 ? round1((b.count / total) * 100) : 0;
    if (b.count > maxBucketCount) maxBucketCount = b.count;
  }

  const tiers = SCORE_TIER_DEFS.map((def) => {
    const count = tierCounts[def.key] || 0;
    return {
      ...def,
      count,
      percent: total > 0 ? round1((count / total) * 100) : 0
    };
  });

  const averageBucketIndex = total > 0 ? getHistogramBucketIndex(sum / total) : -1;

  return {
    total,
    maxBucketCount,
    averageBucketIndex,
    buckets,
    tiers
  };
}

export function computePartBreakdownAnalytics(submissions = []) {
  const list = Array.isArray(submissions) ? submissions : [];
  const acc = {
    multiple_choice: { earned: 0, max: 0, submissionCount: 0 },
    true_false: { earned: 0, max: 0, submissionCount: 0 },
    short_answer: { earned: 0, max: 0, submissionCount: 0 }
  };

  for (const sub of list) {
    const bd = sub?.breakdown;
    if (!bd || typeof bd !== "object") continue;
    for (const part of GDPT_PART_META) {
      const p = bd[part.key];
      const maxPts = Number(p?.max);
      const earnedPts = Number(p?.earned);
      if (Number.isFinite(maxPts) && maxPts > 0 && Number.isFinite(earnedPts)) {
        acc[part.key].earned += Math.max(0, earnedPts);
        acc[part.key].max += maxPts;
        acc[part.key].submissionCount += 1;
      }
    }
  }

  const parts = GDPT_PART_META.map((meta) => {
    const a = acc[meta.key];
    if (a.submissionCount === 0 || a.max <= 0) {
      return {
        ...meta,
        submissionCount: 0,
        avgEarned: null,
        avgMax: null,
        completionRate: null
      };
    }
    return {
      ...meta,
      submissionCount: a.submissionCount,
      avgEarned: round2(a.earned / a.submissionCount),
      avgMax: round2(a.max / a.submissionCount),
      completionRate: round1((a.earned / a.max) * 100)
    };
  });

  let weakestPart = null;
  for (const p of parts) {
    if (p.completionRate === null) continue;
    if (!weakestPart || p.completionRate < weakestPart.completionRate) {
      weakestPart = p;
    }
  }

  return { parts, weakestPart };
}

export function groupAnalyticsByClass(submissions = []) {
  const list = Array.isArray(submissions) ? submissions : [];
  const groups = new Map();

  for (const raw of list) {
    const item = raw.resolved_class_key ? raw : resolveSubmissionMeta(raw);
    const key = item.resolved_class_key;
    if (!groups.has(key)) {
      groups.set(key, {
        classKey: key,
        classLabel: item.resolved_class_label,
        items: []
      });
    }
    groups.get(key).items.push(item);
  }

  const rows = [];
  for (const group of groups.values()) {
    const kpis = computeScoreKpis(group.items);
    const hist = computeScoreHistogram(group.items);
    rows.push({
      classKey: group.classKey,
      classLabel: group.classLabel,
      uniqueStudents: kpis.uniqueStudents,
      attemptCount: kpis.attemptCount,
      average: kpis.average,
      median: kpis.median,
      maxScore: kpis.maxScore,
      minScore: kpis.minScore,
      passCount: kpis.passCount,
      passRate: kpis.passRate,
      goodCount: kpis.goodCount,
      goodRate: kpis.goodRate,
      tiers: hist.tiers
    });
  }

  rows.sort((a, b) => {
    if (a.classKey === UNASSIGNED_CLASS_KEY) return 1;
    if (b.classKey === UNASSIGNED_CLASS_KEY) return -1;
    return a.classLabel.localeCompare(b.classLabel, "vi", { numeric: true });
  });

  return rows;
}

export function groupAnalyticsByExam(submissions = [], examsById = {}) {
  const list = Array.isArray(submissions) ? submissions : [];
  const groups = new Map();

  for (const raw of list) {
    const item = raw.resolved_exam_title ? raw : resolveSubmissionMeta(raw, { examsById });
    const examId = item.exam_id || "unknown";
    if (!groups.has(examId)) {
      groups.set(examId, {
        examId,
        title: item.resolved_exam_title,
        subject: item.resolved_subject,
        gradeLevel: item.resolved_grade_level,
        examMode: item.resolved_exam_mode,
        classKeys: new Set(),
        items: []
      });
    }
    const g = groups.get(examId);
    g.items.push(item);
    if (item.resolved_class_key && item.resolved_class_key !== UNASSIGNED_CLASS_KEY) {
      g.classKeys.add(item.resolved_class_key);
    }
  }

  const rows = [];
  for (const g of groups.values()) {
    const kpis = computeScoreKpis(g.items);
    const bd = computePartBreakdownAnalytics(g.items);
    const partCompletion = {
      multiple_choice: bd.parts[0].completionRate,
      true_false: bd.parts[1].completionRate,
      short_answer: bd.parts[2].completionRate
    };
    rows.push({
      examId: g.examId,
      title: g.title,
      subject: g.subject,
      gradeLevel: g.gradeLevel,
      examMode: g.examMode,
      classCount: g.classKeys.size,
      uniqueStudents: kpis.uniqueStudents,
      attemptCount: kpis.attemptCount,
      average: kpis.average,
      median: kpis.median,
      passRate: kpis.passRate,
      goodRate: kpis.goodRate,
      partCompletion
    });
  }

  rows.sort((a, b) => b.attemptCount - a.attemptCount || (b.average ?? 0) - (a.average ?? 0));
  return rows;
}

export function groupAnalyticsByStudent(submissions = []) {
  const list = Array.isArray(submissions) ? submissions : [];
  const groups = new Map();

  for (const raw of list) {
    const item = raw.resolved_student_name ? raw : resolveSubmissionMeta(raw);
    const uid = item.user_id || item.id || "unknown";
    if (!groups.has(uid)) {
      groups.set(uid, {
        userId: uid,
        studentName: item.resolved_student_name,
        studentUsername: item.resolved_student_username,
        classKey: item.resolved_class_key,
        classLabel: item.resolved_class_label,
        examIds: new Set(),
        items: [],
        latestSubmittedAt: item.created_at || null,
        latestSubmittedAtMs: item.created_at_ms || 0
      });
    }
    const g = groups.get(uid);
    g.items.push(item);
    if (item.exam_id) g.examIds.add(item.exam_id);
    if (item.created_at_ms >= g.latestSubmittedAtMs) {
      g.latestSubmittedAtMs = item.created_at_ms;
      g.latestSubmittedAt = item.created_at || g.latestSubmittedAt;
      if (item.resolved_student_name && item.resolved_student_name !== "Thí sinh") {
        g.studentName = item.resolved_student_name;
      }
      if (item.resolved_student_username) {
        g.studentUsername = item.resolved_student_username;
      }
      if (item.resolved_class_key !== UNASSIGNED_CLASS_KEY) {
        g.classKey = item.resolved_class_key;
        g.classLabel = item.resolved_class_label;
      }
    }
  }

  const rows = [];
  for (const g of groups.values()) {
    const kpis = computeScoreKpis(g.items);
    rows.push({
      userId: g.userId,
      studentName: g.studentName,
      studentUsername: g.studentUsername,
      classKey: g.classKey,
      classLabel: g.classLabel,
      examCount: g.examIds.size,
      attemptCount: kpis.attemptCount,
      average: kpis.average,
      maxScore: kpis.maxScore,
      minScore: kpis.minScore,
      violationCount: kpis.totalViolations,
      autoSubmittedCount: kpis.autoSubmittedCount,
      latestSubmittedAt: g.latestSubmittedAt,
      latestSubmittedAtMs: g.latestSubmittedAtMs
    });
  }

  rows.sort(
    (a, b) => (b.average ?? -1) - (a.average ?? -1) || b.latestSubmittedAtMs - a.latestSubmittedAtMs
  );
  return rows;
}

export function diffNewSubmissions(
  prevList = [],
  nextList = [],
  maxItems = 3,
  { examsById = {}, usersById = {} } = {}
) {
  const prevIds = new Set((Array.isArray(prevList) ? prevList : []).map((s) => s.id));
  const nextArr = Array.isArray(nextList) ? nextList : [];

  const added = [];
  const changedClassKeys = new Set();
  const changedExamIds = new Set();
  const changedStudentIds = new Set();
  const changedBucketIndices = new Set();

  for (const raw of nextArr) {
    if (!raw?.id || prevIds.has(raw.id)) continue;
    const item = resolveSubmissionMeta(raw, { examsById, usersById });
    added.push(item);
    changedClassKeys.add(item.resolved_class_key);
    if (item.exam_id) changedExamIds.add(item.exam_id);
    if (item.user_id) changedStudentIds.add(item.user_id);
    changedBucketIndices.add(getHistogramBucketIndex(item.score));
  }

  added.sort((a, b) => b.created_at_ms - a.created_at_ms);

  return {
    newSubmissions: added,
    newCount: added.length,
    tickerItems: added.slice(0, Math.max(1, maxItems)),
    changedClassKeys: Array.from(changedClassKeys),
    changedExamIds: Array.from(changedExamIds),
    changedStudentIds: Array.from(changedStudentIds),
    changedBucketIndices: Array.from(changedBucketIndices)
  };
}

export function buildAnalyticsSnapshot(
  submissions = [],
  {
    allowedSubjects = null,
    subject = "",
    gradeLevel = "",
    examId = "",
    classCode = "",
    examMode = "",
    attemptMode = "best",
    examsById = {},
    usersById = {}
  } = {}
) {
  const scopedRaw = filterSubmissionsByScope(submissions, {
    allowedSubjects,
    subject,
    gradeLevel,
    examId,
    classCode,
    examMode,
    examsById,
    usersById
  });

  const activeSubmissions = deduplicateSubmissionsByMode(scopedRaw, attemptMode);
  const kpis = computeScoreKpis(activeSubmissions, scopedRaw.length);
  const histogram = computeScoreHistogram(activeSubmissions);
  const partBreakdown = computePartBreakdownAnalytics(activeSubmissions);
  const byClass = groupAnalyticsByClass(activeSubmissions);
  const byExam = groupAnalyticsByExam(activeSubmissions, examsById);
  const byStudent = groupAnalyticsByStudent(activeSubmissions);

  return {
    rawCount: scopedRaw.length,
    activeCount: activeSubmissions.length,
    kpis,
    histogram,
    partBreakdown,
    byClass,
    byExam,
    byStudent
  };
}

export function buildExcelSheetsData(analytics) {
  const byClass = Array.isArray(analytics?.byClass) ? analytics.byClass : [];
  const byExam = Array.isArray(analytics?.byExam) ? analytics.byExam : [];
  const byStudent = Array.isArray(analytics?.byStudent) ? analytics.byStudent : [];

  const So_sanh_theo_lop = byClass.map((row) => ({
    "Lớp": row.classLabel,
    "Thí sinh dự thi": row.uniqueStudents,
    "Số lượt nộp": row.attemptCount,
    "Điểm TB": row.average ?? "",
    "Trung vị": row.median ?? "",
    "Cao nhất": row.maxScore ?? "",
    "Thấp nhất": row.minScore ?? "",
    "Tỷ lệ đạt >= 5,0 (%)": row.passRate,
    "Tỷ lệ giỏi >= 8,0 (%)": row.goodRate
  }));

  const Thong_ke_theo_de = byExam.map((row) => ({
    "Tên đề thi": row.title,
    "Bộ môn": row.subject || "",
    "Khối": row.gradeLevel || "",
    "Hình thức": row.examMode === "official" ? "Thi chính thức" : "Luyện tập",
    "Số lớp tham gia": row.classCount,
    "Số thí sinh": row.uniqueStudents,
    "Số lượt nộp": row.attemptCount,
    "Điểm TB": row.average ?? "",
    "Trung vị": row.median ?? "",
    "Tỷ lệ đạt >= 5,0 (%)": row.passRate,
    "Hoàn thành Phần I (%)": row.partCompletion?.multiple_choice ?? "",
    "Hoàn thành Phần II (%)": row.partCompletion?.true_false ?? "",
    "Hoàn thành Phần III (%)": row.partCompletion?.short_answer ?? ""
  }));

  const Danh_sach_thi_sinh = byStudent.map((row) => ({
    "Họ và tên": row.studentName,
    "Mã tài khoản": row.studentUsername || "",
    "Lớp": row.classLabel,
    "Số đề đã làm": row.examCount,
    "Điểm TB": row.average ?? "",
    "Cao nhất": row.maxScore ?? "",
    "Thấp nhất": row.minScore ?? "",
    "Số vi phạm": row.violationCount,
    "Nộp gần nhất": row.latestSubmittedAt || ""
  }));

  return {
    So_sanh_theo_lop,
    Thong_ke_theo_de,
    Danh_sach_thi_sinh
  };
}
