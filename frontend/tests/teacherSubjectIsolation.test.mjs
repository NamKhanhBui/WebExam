import assert from "node:assert/strict";
import {
  CANONICAL_THPT_SUBJECTS,
  normalizeSubjectName,
  normalizeSubjectList,
  canUserManageSubject,
  isTeacherOnlyUser,
  getUserAssignedSubjects,
  normalizeBulkImportRows
} from "../api/_bulkAndScoreboardLogic.js";

// ===============================================================
// Suite 1: normalizeSubjectName & normalizeSubjectList
// ===============================================================
assert.equal(CANONICAL_THPT_SUBJECTS.length, 10);
assert.equal(normalizeSubjectName("toan"), "Toán");
assert.equal(normalizeSubjectName("Toán học"), "Toán");
assert.equal(normalizeSubjectName("Tổ Toán"), "Toán");
assert.equal(normalizeSubjectName("ly"), "Vật lí");
assert.equal(normalizeSubjectName("Vật lý"), "Vật lí");
assert.equal(normalizeSubjectName("hoa"), "Hóa học");
assert.equal(normalizeSubjectName("Hóa"), "Hóa học");
assert.equal(normalizeSubjectName("sinh"), "Sinh học");
assert.equal(normalizeSubjectName("su"), "Lịch sử");
assert.equal(normalizeSubjectName("dia"), "Địa lí");
assert.equal(normalizeSubjectName("Địa lý"), "Địa lí");
assert.equal(normalizeSubjectName("gdktpl"), "Giáo dục kinh tế và pháp luật");
assert.equal(normalizeSubjectName("GDKT&PL"), "Giáo dục kinh tế và pháp luật");
assert.equal(normalizeSubjectName("ktpl"), "Giáo dục kinh tế và pháp luật");
assert.equal(normalizeSubjectName("tin"), "Tin học");
assert.equal(normalizeSubjectName("anh"), "Tiếng Anh");
assert.equal(normalizeSubjectName("Ngoại ngữ"), "Tiếng Anh");
assert.equal(normalizeSubjectName("cong nghe"), "Công nghệ");
assert.equal(normalizeSubjectName("Môn tự chế XYZ"), null);

assert.deepEqual(normalizeSubjectList("Vật lý, Công nghệ"), ["Vật lí", "Công nghệ"]);
assert.deepEqual(normalizeSubjectList("Tổ Toán - Tin"), ["Toán", "Tin học"]);
assert.deepEqual(normalizeSubjectList(["toan", "Toán học", "Môn lạ", "hoa"]), [
  "Toán",
  "Hóa học"
]);
assert.deepEqual(normalizeSubjectList("gdktpl; anh, toan, ly, hoa, sinh"), [
  "Giáo dục kinh tế và pháp luật",
  "Tiếng Anh",
  "Toán",
  "Vật lí",
  "Hóa học"
]); // capped at 5
assert.deepEqual(normalizeSubjectList(""), []);
assert.deepEqual(normalizeSubjectList(null), []);

// ===============================================================
// Suite 2: canUserManageSubject (Zero-Trust / Least Privilege)
// ===============================================================
const adminUser = { roles: ["admin"], assigned_subjects: [] };
const mathTeacher = { roles: ["teacher"], assigned_subjects: ["Toán"] };
const dualTeacher = { roles: ["teacher"], assigned_subjects: ["Vật lí", "Công nghệ"] };
const unassignedTeacher = { roles: ["teacher"], assigned_subjects: [] };
const legacyTeacher = { roles: ["teacher"] };
const studentUser = { roles: ["student"], assigned_subjects: ["Toán"] };

assert.equal(canUserManageSubject(adminUser, "Toán"), true);
assert.equal(canUserManageSubject(adminUser, "Tiếng Anh"), true);
assert.equal(canUserManageSubject(adminUser, "Chuyên đề riêng"), true);
assert.equal(isTeacherOnlyUser(adminUser), false);

assert.equal(canUserManageSubject(mathTeacher, "Toán"), true);
assert.equal(canUserManageSubject(mathTeacher, "Vật lí"), false);
assert.equal(canUserManageSubject(mathTeacher, "Môn tự chế"), false);
assert.equal(isTeacherOnlyUser(mathTeacher), true);
assert.deepEqual(getUserAssignedSubjects(mathTeacher), ["Toán"]);

assert.equal(canUserManageSubject(dualTeacher, "Vật lí"), true);
assert.equal(canUserManageSubject(dualTeacher, "Công nghệ"), true);
assert.equal(canUserManageSubject(dualTeacher, "Hóa học"), false);

// Zero-Trust: unassigned teacher has NO fallback access
assert.equal(canUserManageSubject(unassignedTeacher, "Toán"), false);
assert.equal(canUserManageSubject(legacyTeacher, "Toán"), false);
assert.deepEqual(getUserAssignedSubjects(legacyTeacher), []);

// Student cannot manage any subject even if assigned_subjects were injected
assert.equal(canUserManageSubject(studentUser, "Toán"), false);
assert.equal(isTeacherOnlyUser(studentUser), false);

// ===============================================================
// Suite 3: normalizeBulkImportRows extracts Bo_mon_giang_day & Lop_hoac_To
// ===============================================================
const bulk = normalizeBulkImportRows([
  {
    Ho_va_Ten: "Lê Minh Cường",
    Lop_hoac_To: "Tổ Toán - Tin",
    Ma_tai_khoan: "gv_cuong",
    Vai_tro: "giao_vien",
    Bo_mon_giang_day: "Toán"
  },
  {
    Ho_va_Ten: "Phạm Thu Hà",
    Lop_hoac_To: "Tổ Vật lý - Công nghệ",
    Ma_tai_khoan: "gv_ha",
    Vai_tro: "giao_vien",
    Bo_mon_giang_day: ""
  },
  {
    Ho_va_Ten: "Nguyễn Văn An",
    Lop_hoac_To: "12A1",
    Ma_tai_khoan: "hs_an",
    Vai_tro: "hoc_sinh",
    Bo_mon_giang_day: "Toán"
  }
]);

assert.equal(bulk.validRows.length, 3);
assert.deepEqual(bulk.validRows[0].assigned_subjects, ["Toán"]);
assert.deepEqual(bulk.validRows[1].assigned_subjects, ["Vật lí", "Công nghệ"]);
assert.deepEqual(bulk.validRows[2].assigned_subjects, []);

console.log("teacherSubjectIsolation.test.mjs: 3 test suites passed.");
