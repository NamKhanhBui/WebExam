import assert from "node:assert/strict";
import {
  UNASSIGNED_CLASS_KEY,
  UNASSIGNED_CLASS_LABEL,
  filterSubmissionsByScope,
  deduplicateSubmissionsByMode,
  computeScoreKpis,
  computeScoreHistogram,
  computePartBreakdownAnalytics,
  groupAnalyticsByClass,
  groupAnalyticsByExam,
  groupAnalyticsByStudent,
  diffNewSubmissions,
  buildAnalyticsSnapshot,
  buildExcelSheetsData
} from "../api/_analyticsLogic.js";

const EXAMS_BY_ID = {
  ex_math_12: {
    id: "ex_math_12",
    title: "Kiểm tra giữa kì I Toán 12",
    subject: "Toán",
    grade_level: "12",
    exam_mode: "official"
  },
  ex_math_11: {
    id: "ex_math_11",
    title: "Ôn tập Chương 2 Toán 11",
    subject: "Toán",
    grade_level: "11",
    exam_mode: "practice"
  },
  ex_phys_12: {
    id: "ex_phys_12",
    title: "Thi thử Vật lí 12",
    subject: "Vật lí",
    grade_level: "12",
    exam_mode: "official"
  }
};

const SAMPLE_SUBMISSIONS = [
  {
    id: "sub_1",
    exam_id: "ex_math_12",
    title: "Kiểm tra giữa kì I Toán 12",
    subject: "Toán",
    grade_level: "12",
    user_id: "u_an",
    student_name: "Nguyễn Văn An",
    student_username: "hs12a1_01",
    student_class: "12a1",
    score: 8.0,
    duration_seconds: 1800,
    violation_count: 0,
    auto_submitted_reason: null,
    created_at: "2026-10-10T08:30:00.000Z",
    breakdown: {
      multiple_choice: { earned: 2.5, max: 3.0, count: 12 },
      true_false: { earned: 3.0, max: 4.0, count: 4 },
      short_answer: { earned: 2.5, max: 3.0, count: 6 }
    }
  },
  // Second attempt by same student on same exam: same score (8.0) but shorter duration (1500s) -> should win in "best" mode
  {
    id: "sub_2",
    exam_id: "ex_math_12",
    title: "Kiểm tra giữa kì I Toán 12",
    subject: "Toán",
    grade_level: "12",
    user_id: "u_an",
    student_name: "Nguyễn Văn An",
    student_username: "hs12a1_01",
    student_class: " 12 A 1 ",
    score: 8.0,
    duration_seconds: 1500,
    violation_count: 0,
    auto_submitted_reason: null,
    created_at: "2026-10-10T09:00:00.000Z",
    breakdown: {
      multiple_choice: { earned: 2.75, max: 3.0, count: 12 },
      true_false: { earned: 2.75, max: 4.0, count: 4 },
      short_answer: { earned: 2.5, max: 3.0, count: 6 }
    }
  },
  // Lower score attempt by u_binh
  {
    id: "sub_3",
    exam_id: "ex_math_12",
    title: "Kiểm tra giữa kì I Toán 12",
    subject: "Toán",
    grade_level: "12",
    user_id: "u_binh",
    student_name: "Trần Thị Bình",
    student_username: "hs12a1_02",
    student_class: "12A1",
    score: 4.5,
    duration_seconds: 2100,
    violation_count: 2,
    auto_submitted_reason: "violation_limit",
    created_at: "2026-10-10T08:40:00.000Z",
    breakdown: {
      multiple_choice: { earned: 2.0, max: 3.0, count: 12 },
      true_false: { earned: 1.5, max: 4.0, count: 4 },
      short_answer: { earned: 1.0, max: 3.0, count: 6 }
    }
  },
  // Higher score attempt by u_binh -> should win in "best" mode
  {
    id: "sub_4",
    exam_id: "ex_math_12",
    title: "Kiểm tra giữa kì I Toán 12",
    subject: "Toán",
    grade_level: "12",
    user_id: "u_binh",
    student_name: "Trần Thị Bình",
    student_username: "hs12a1_02",
    student_class: "12A1",
    score: 5.0,
    duration_seconds: 2200,
    violation_count: 1,
    auto_submitted_reason: null,
    created_at: "2026-10-10T09:10:00.000Z",
    breakdown: {
      multiple_choice: { earned: 2.25, max: 3.0, count: 12 },
      true_false: { earned: 1.75, max: 4.0, count: 4 },
      short_answer: { earned: 1.0, max: 3.0, count: 6 }
    }
  },
  // Perfect score 10.0, missing class -> UNASSIGNED_CLASS_KEY
  {
    id: "sub_5",
    exam_id: "ex_math_11",
    title: "Ôn tập Chương 2 Toán 11",
    subject: "Toán",
    grade_level: "11",
    user_id: "u_chi",
    student_name: "Lê Minh Chi",
    student_username: "hs11a2_03",
    student_class: "",
    score: 10.0,
    duration_seconds: 1200,
    violation_count: 0,
    auto_submitted_reason: null,
    created_at: "2026-10-10T09:20:00.000Z",
    breakdown: null
  },
  // Physics exam submission (should be excluded for Math-only teacher)
  {
    id: "sub_6",
    exam_id: "ex_phys_12",
    title: "Thi thử Vật lí 12",
    subject: "Vật lí",
    grade_level: "12",
    user_id: "u_dung",
    student_name: "Phạm Quốc Dũng",
    student_username: "hs12a2_04",
    student_class: "12A2",
    score: 9.0,
    duration_seconds: 1600,
    violation_count: 0,
    auto_submitted_reason: null,
    created_at: "2026-10-10T09:30:00.000Z",
    breakdown: {
      multiple_choice: { earned: 4.5, max: 4.5, count: 18 },
      true_false: { earned: 3.0, max: 4.0, count: 4 },
      short_answer: { earned: 1.5, max: 1.5, count: 6 }
    }
  }
];

// ===============================================================
// Suite 1: Attempt deduplication ("best" vs "all") & real-time recompute
// ===============================================================
{
  const best = deduplicateSubmissionsByMode(SAMPLE_SUBMISSIONS, "best");
  assert.equal(best.length, 4, "best mode keeps 1 submission per (exam_id, user_id)");
  const anBest = best.find((s) => s.user_id === "u_an");
  assert.equal(anBest.id, "sub_2", "on score tie, shorter duration_seconds wins");
  const binhBest = best.find((s) => s.user_id === "u_binh");
  assert.equal(binhBest.id, "sub_4", "higher score wins");

  const all = deduplicateSubmissionsByMode(SAMPLE_SUBMISSIONS, "all");
  assert.equal(all.length, 6, "all mode keeps every submission");

  // Simulate real-time arrival of a new higher-score submission for u_binh
  const nextSnapshot = [
    ...SAMPLE_SUBMISSIONS,
    {
      ...SAMPLE_SUBMISSIONS[3],
      id: "sub_7",
      score: 9.25,
      duration_seconds: 1900,
      created_at: "2026-10-10T09:45:00.000Z"
    }
  ];
  const bestAfter = deduplicateSubmissionsByMode(nextSnapshot, "best");
  assert.equal(bestAfter.find((s) => s.user_id === "u_binh").id, "sub_7");
  assert.equal(bestAfter.find((s) => s.user_id === "u_binh").score, 9.25);
}

// ===============================================================
// Suite 2: KPIs (mean, median, stdDev, pass >= 5.0, good >= 8.0) & boundaries
// ===============================================================
{
  // Scores: [0, 5.0, 8.0, 9.0, 10.0] -> mean = 6.4, median = 8.0, pass = 4/5 (80%), good = 3/5 (60%)
  const boundarySubs = [
    { id: "b1", user_id: "u1", exam_id: "e1", score: 0, violation_count: 0, auto_submitted_reason: null },
    { id: "b2", user_id: "u2", exam_id: "e1", score: 5.0, violation_count: 1, auto_submitted_reason: null },
    { id: "b3", user_id: "u3", exam_id: "e1", score: 8.0, violation_count: 0, auto_submitted_reason: null },
    { id: "b4", user_id: "u4", exam_id: "e1", score: 9.0, violation_count: 3, auto_submitted_reason: "violation_limit" },
    { id: "b5", user_id: "u5", exam_id: "e1", score: 10.0, violation_count: 0, auto_submitted_reason: null }
  ];

  const kpis = computeScoreKpis(boundarySubs, 7);
  assert.equal(kpis.uniqueStudents, 5);
  assert.equal(kpis.attemptCount, 5);
  assert.equal(kpis.totalRawSubmissions, 7);
  assert.equal(kpis.average, 6.4);
  assert.equal(kpis.median, 8);
  // Variance = ((0-6.4)^2 + (5-6.4)^2 + (8-6.4)^2 + (9-6.4)^2 + (10-6.4)^2) / 5
  // = (40.96 + 1.96 + 2.56 + 6.76 + 12.96) / 5 = 65.2 / 5 = 13.04 -> sqrt = 3.611... -> 3.61
  assert.equal(kpis.stdDev, 3.61);
  assert.equal(kpis.passCount, 4);
  assert.equal(kpis.passRate, 80);
  assert.equal(kpis.goodCount, 3);
  assert.equal(kpis.goodRate, 60);
  assert.equal(kpis.minScore, 0);
  assert.equal(kpis.maxScore, 10);
  assert.equal(kpis.violationSubmissions, 2);
  assert.equal(kpis.totalViolations, 4);
  assert.equal(kpis.autoSubmittedCount, 1);

  // Even-length median test: [4.0, 6.0, 8.0, 10.0] -> median = 7.0
  const evenKpis = computeScoreKpis([
    { id: "e1", user_id: "u1", score: 10 },
    { id: "e2", user_id: "u2", score: 4 },
    { id: "e3", user_id: "u3", score: 8 },
    { id: "e4", user_id: "u4", score: 6 }
  ]);
  assert.equal(evenKpis.median, 7);

  // Histogram boundary checks: 0 -> bucket 0, 5.0 -> bucket 5, 8.0 -> bucket 8, 9.0 -> bucket 9, 10.0 -> bucket 9
  const hist = computeScoreHistogram(boundarySubs);
  assert.equal(hist.buckets.length, 10);
  assert.equal(hist.buckets[0].label, "[0; 1)");
  assert.equal(hist.buckets[0].count, 1);
  assert.equal(hist.buckets[5].label, "[5; 6)");
  assert.equal(hist.buckets[5].count, 1);
  assert.equal(hist.buckets[8].label, "[8; 9)");
  assert.equal(hist.buckets[8].count, 1);
  assert.equal(hist.buckets[9].label, "[9; 10]");
  assert.equal(hist.buckets[9].count, 2, "both 9.0 and 10.0 fall into [9; 10]");
  assert.equal(hist.averageBucketIndex, 6, "average 6.4 falls into bucket [6; 7)");

  assert.equal(hist.tiers.find((t) => t.key === "below5").count, 1);
  assert.equal(hist.tiers.find((t) => t.key === "avg").count, 1);
  assert.equal(hist.tiers.find((t) => t.key === "fair").count, 0);
  assert.equal(hist.tiers.find((t) => t.key === "good").count, 1);
  assert.equal(hist.tiers.find((t) => t.key === "excellent").count, 2);
}

// ===============================================================
// Suite 3: GDPT 2018 3-part breakdown (full & missing breakdown)
// ===============================================================
{
  const bestSubs = deduplicateSubmissionsByMode(SAMPLE_SUBMISSIONS, "best");
  // bestSubs has sub_2 (MC 2.75/3, TF 2.75/4, SA 2.5/3), sub_4 (MC 2.25/3, TF 1.75/4, SA 1.0/3),
  // sub_5 (breakdown: null), sub_6 (MC 4.5/4.5, TF 3.0/4, SA 1.5/1.5)
  const breakdown = computePartBreakdownAnalytics(bestSubs);
  assert.equal(breakdown.parts.length, 3);

  const mc = breakdown.parts.find((p) => p.key === "multiple_choice");
  const tf = breakdown.parts.find((p) => p.key === "true_false");
  const sa = breakdown.parts.find((p) => p.key === "short_answer");

  assert.equal(mc.submissionCount, 3, "ignores null breakdown");
  // MC: (2.75 + 2.25 + 4.5) / (3 + 3 + 4.5) = 9.5 / 10.5 = 90.5%
  assert.equal(mc.completionRate, 90.5);
  // TF: (2.75 + 1.75 + 3.0) / (4 + 4 + 4) = 7.5 / 12 = 62.5%
  assert.equal(tf.completionRate, 62.5);
  // SA: (2.5 + 1.0 + 1.5) / (3 + 3 + 1.5) = 5.0 / 7.5 = 66.7%
  assert.equal(sa.completionRate, 66.7);
  assert.equal(breakdown.weakestPart.key, "true_false", "Part II has lowest completion rate");

  // All missing breakdowns -> graceful null completionRate & null weakestPart
  const emptyBreakdown = computePartBreakdownAnalytics([{ id: "x", score: 7, breakdown: null }]);
  assert.equal(emptyBreakdown.weakestPart, null);
  assert.equal(emptyBreakdown.parts[0].completionRate, null);
}

// ===============================================================
// Suite 4: Grouping by Class, Exam, Student & Teacher Subject Isolation
// ===============================================================
{
  // Teacher assigned only to ["Toán"] must never see Vật lí submissions
  const mathOnly = filterSubmissionsByScope(SAMPLE_SUBMISSIONS, {
    allowedSubjects: ["Toán"],
    examsById: EXAMS_BY_ID
  });
  assert.equal(mathOnly.length, 5);
  assert.equal(mathOnly.some((s) => s.subject === "Vật lí"), false);

  // Teacher with empty assigned_subjects sees nothing
  const unassignedTeacher = filterSubmissionsByScope(SAMPLE_SUBMISSIONS, {
    allowedSubjects: [],
    examsById: EXAMS_BY_ID
  });
  assert.equal(unassignedTeacher.length, 0);

  // Snapshot with all subjects (Admin) in "best" mode
  const snap = buildAnalyticsSnapshot(SAMPLE_SUBMISSIONS, {
    allowedSubjects: null,
    examsById: EXAMS_BY_ID,
    attemptMode: "best"
  });

  // Classes: "12A1" (u_an + u_binh normalized from "12a1", " 12 A 1 ", "12A1"), "12A2" (u_dung), UNASSIGNED (u_chi)
  assert.equal(snap.byClass.length, 3);
  const c12a1 = snap.byClass.find((c) => c.classKey === "12A1");
  assert.ok(c12a1, "12A1 normalized properly");
  assert.equal(c12a1.uniqueStudents, 2);
  assert.equal(c12a1.average, 6.5); // (8.0 + 5.0) / 2
  const cUnassigned = snap.byClass.find((c) => c.classKey === UNASSIGNED_CLASS_KEY);
  assert.ok(cUnassigned, "empty class grouped into UNASSIGNED_CLASS_KEY");
  assert.equal(cUnassigned.classLabel, UNASSIGNED_CLASS_LABEL);
  assert.equal(cUnassigned.average, 10);

  // Exams: 3 exams
  assert.equal(snap.byExam.length, 3);
  const math12Exam = snap.byExam.find((e) => e.examId === "ex_math_12");
  assert.equal(math12Exam.uniqueStudents, 2);
  assert.equal(math12Exam.classCount, 1);
  assert.equal(math12Exam.average, 6.5);

  // Students: 4 unique students
  assert.equal(snap.byStudent.length, 4);
  const stBinh = snap.byStudent.find((s) => s.userId === "u_binh");
  assert.equal(stBinh.classLabel, "12A1");
  assert.equal(stBinh.average, 5);
  assert.equal(stBinh.violationCount, 1);

  // Excel sheets structure
  const sheets = buildExcelSheetsData(snap);
  assert.equal(sheets.So_sanh_theo_lop.length, 3);
  assert.equal(sheets.Thong_ke_theo_de.length, 3);
  assert.equal(sheets.Danh_sach_thi_sinh.length, 4);
}

// ===============================================================
// Suite 5: Real-Time Snapshot Diff (Live Ticker & Highlight Tracking)
// ===============================================================
{
  const prev = SAMPLE_SUBMISSIONS.slice(0, 4);
  const next = SAMPLE_SUBMISSIONS.slice(0, 6); // sub_5 & sub_6 arrived

  const diff = diffNewSubmissions(prev, next, 3);
  assert.equal(diff.newCount, 2);
  assert.equal(diff.tickerItems.length, 2);
  // Newest first: sub_6 (09:30) before sub_5 (09:20)
  assert.equal(diff.tickerItems[0].id, "sub_6");
  assert.equal(diff.tickerItems[1].id, "sub_5");
  assert.equal(diff.changedClassKeys.includes("12A2"), true);
  assert.equal(diff.changedClassKeys.includes(UNASSIGNED_CLASS_KEY), true);
  assert.equal(diff.changedExamIds.includes("ex_phys_12"), true);
  assert.equal(diff.changedStudentIds.includes("u_dung"), true);
}

console.log("scoreAnalyticsLogic.test.mjs: 5 test suites passed.");
