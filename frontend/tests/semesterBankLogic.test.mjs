import assert from "node:assert/strict";
import {
  GRADE_LEVELS,
  normalizeGradeLevel,
  getGradeLabel,
  SEMESTERS,
  EXAM_SEMESTER_OPTIONS,
  normalizeSemester,
  getSemesterLabel
} from "../src/constants/thpt2018.js";
import {
  filterBankQuestionsBySemester,
  pickMatrixQuestionsBySemester
} from "../src/utils/semesterBankLogic.js";

// 1. Grade levels: only 10, 11, 12 (no thpt_qg) and legacy thpt_qg maps to 12
assert.deepEqual(
  GRADE_LEVELS.map((g) => g.value),
  ["10", "11", "12"],
  "GRADE_LEVELS must only contain 10, 11, 12"
);
assert.equal(normalizeGradeLevel("thpt_qg"), "12");
assert.equal(normalizeGradeLevel(""), "12");
assert.equal(normalizeGradeLevel("10"), "10");
assert.equal(getGradeLabel("thpt_qg"), "Khối 12");
assert.equal(getGradeLabel("11"), "Khối 11");

// 2. Semesters
assert.deepEqual(
  SEMESTERS.map((s) => s.value),
  ["1", "2"]
);
assert.deepEqual(
  EXAM_SEMESTER_OPTIONS.map((s) => s.value),
  ["1", "2", "mixed"]
);
assert.equal(normalizeSemester("1"), "1");
assert.equal(normalizeSemester("2"), "2");
assert.equal(normalizeSemester("mixed", { allowMixed: true }), "mixed");
assert.equal(normalizeSemester("mixed", { allowMixed: false }), "1");
assert.equal(getSemesterLabel("1", { short: true }), "Kỳ 1");
assert.equal(getSemesterLabel("2", { short: true }), "Kỳ 2");
assert.equal(getSemesterLabel("mixed", { short: true }), "Kỳ 1 & 2");
assert.equal(getSemesterLabel(""), "");

// 3. Filtering & Matrix picking across Semester 1, Semester 2, and Mixed
const mockBank = [
  { id: "mc1_1", question_type: "multiple_choice", semester: "1" },
  { id: "mc1_2", question_type: "multiple_choice", semester: "1" },
  { id: "mc1_3", question_type: "multiple_choice", semester: "1" },
  { id: "mc2_1", question_type: "multiple_choice", semester: "2" },
  { id: "mc2_2", question_type: "multiple_choice", semester: "2" },
  { id: "mc2_3", question_type: "multiple_choice", semester: "2" },
  { id: "mc_old", question_type: "multiple_choice" },
  { id: "tf1_1", question_type: "true_false", semester: "1" },
  { id: "tf2_1", question_type: "true_false", semester: "2" },
  { id: "sa1_1", question_type: "short_answer", semester: "1" },
  { id: "sa2_1", question_type: "short_answer", semester: "2" }
];

assert.equal(filterBankQuestionsBySemester(mockBank, "1").length, 5);
assert.equal(filterBankQuestionsBySemester(mockBank, "2").length, 5);
assert.equal(filterBankQuestionsBySemester(mockBank, "mixed").length, 11);

// Deterministic RNG for repeatable test assertions
let seed = 42;
const deterministicRng = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// Pick Semester 1 only
const res1 = pickMatrixQuestionsBySemester(mockBank, {
  mcCount: 2,
  tfCount: 1,
  saCount: 1,
  semesterMode: "1",
  rng: deterministicRng
});
assert.equal(res1.pickedIds.length, 4);
assert.equal(res1.countsBySemester.sem1, 4);
assert.equal(res1.countsBySemester.sem2, 0);

// Pick Semester 2 only
const res2 = pickMatrixQuestionsBySemester(mockBank, {
  mcCount: 2,
  tfCount: 1,
  saCount: 1,
  semesterMode: "2",
  rng: deterministicRng
});
assert.equal(res2.pickedIds.length, 4);
assert.equal(res2.countsBySemester.sem1, 0);
assert.equal(res2.countsBySemester.sem2, 4);

// Pick Mixed (balanced Kỳ 1 + Kỳ 2)
const resMix = pickMatrixQuestionsBySemester(mockBank, {
  mcCount: 4,
  tfCount: 2,
  saCount: 2,
  semesterMode: "mixed",
  rng: deterministicRng
});
assert.equal(resMix.pickedIds.length, 8);
assert.equal(resMix.countsBySemester.sem1, 4, "Mixed mode should balance Kỳ 1 picks");
assert.equal(resMix.countsBySemester.sem2, 4, "Mixed mode should balance Kỳ 2 picks");

// Pick Mixed when requesting more than available in sem1+sem2 -> fills from legacy
const resMixOverflow = pickMatrixQuestionsBySemester(mockBank, {
  mcCount: 7,
  tfCount: 0,
  saCount: 0,
  semesterMode: "mixed",
  rng: deterministicRng
});
assert.equal(resMixOverflow.pickedIds.length, 7);
assert.equal(resMixOverflow.countsBySemester.legacy, 1);

console.log("PASS: semesterBankLogic.test.mjs (all grade & semester mix assertions passed)");
