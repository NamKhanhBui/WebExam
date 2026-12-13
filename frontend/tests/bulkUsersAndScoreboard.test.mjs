import assert from "node:assert/strict";
import {
  getPrimaryRole,
  generateReadablePassword,
  normalizeRoleInput,
  normalizeBulkImportRows,
  resolveSubmissionCorrectCounts,
  computeScoreboardStats,
  buildScoreboardExcelRow
} from "../api/_bulkAndScoreboardLogic.js";

function runTests() {
  let passed = 0;

  // TEST 1: getPrimaryRole handles roles[] array (priority admin > teacher > student) and legacy role field
  {
    assert.equal(getPrimaryRole({ roles: ["student"] }), "student");
    assert.equal(getPrimaryRole({ roles: ["student", "teacher"] }), "teacher");
    assert.equal(getPrimaryRole({ roles: ["student", "admin", "teacher"] }), "admin");
    assert.equal(getPrimaryRole({ role: "teacher" }), "teacher");
    assert.equal(getPrimaryRole({ role: "ADMIN" }), "admin");
    assert.equal(getPrimaryRole({}), "student");
    passed++;
  }

  // TEST 2: Excel row normalization, class normalization, Vietnamese/English roles, auto-password, duplicate detection
  {
    const rawRows = [
      {
        Ho_va_Ten: "Nguyễn Văn An",
        Lop_hoac_To: "Lớp 12a1",
        Ma_tai_khoan: "hs12a1_01",
        Mat_khau: "",
        Vai_tro: "Học sinh",
        Email_tuy_chon: ""
      },
      {
        Ho_va_Ten: "Lê Minh Cường",
        Lop_hoac_To: "Tổ Toán - Tin",
        Ma_tai_khoan: "gv_cuong",
        Mat_khau: "Toan2026",
        Vai_tro: "GV",
        Email_tuy_chon: "cuong@thpt.edu.vn"
      },
      {
        Ho_va_Ten: "Trùng Trong Tệp",
        Lop_hoac_To: "12A1",
        Ma_tai_khoan: "HS12A1_01",
        Mat_khau: "123456",
        Vai_tro: "student"
      },
      {
        Ho_va_Ten: "Trùng Hệ Thống",
        Lop_hoac_To: "12A2",
        Ma_tai_khoan: "existing_user",
        Mat_khau: "123456",
        Vai_tro: "HS"
      },
      {
        Ho_va_Ten: "Mật Khẩu Ngắn",
        Lop_hoac_To: "12A2",
        Ma_tai_khoan: "hs_shortpw",
        Mat_khau: "123",
        Vai_tro: "hoc_sinh"
      }
    ];

    const res = normalizeBulkImportRows(rawRows, new Set(["existing_user"]));
    assert.equal(res.rows.length, 5);
    assert.equal(res.validRows.length, 2);
    assert.equal(res.invalidRows.length, 3);

    const hs = res.validRows[0];
    assert.equal(hs.class_name, "12A1");
    assert.equal(hs.role, "student");
    assert.equal(hs.password_auto_generated, true);
    assert.ok(hs.password.length >= 6);
    assert.equal(/[0O1Il]/.test(hs.password), false, "Readable password must omit 0, O, 1, I, l");

    const gv = res.validRows[1];
    assert.equal(gv.role, "teacher");
    assert.equal(gv.class_name, "Tổ Toán - Tin");
    assert.equal(gv.password, "Toan2026");

    assert.ok(res.invalidRows[0].errors.some((e) => e.includes("Trùng mã tài khoản trong tệp Excel")));
    assert.ok(res.invalidRows[1].errors.some((e) => e.includes("đã tồn tại")));
    assert.ok(res.invalidRows[2].errors.some((e) => e.includes("tối thiểu 6 ký tự")));

    assert.equal(normalizeRoleInput("Giáo viên"), "teacher");
    assert.equal(normalizeRoleInput("teacher"), "teacher");
    assert.equal(normalizeRoleInput("HS"), "student");
    assert.ok(generateReadablePassword(8).length === 8);

    passed++;
  }

  // TEST 3: Scoreboard Excel row & correct_count fallback NEVER emit "undefined/undefined"
  {
    const legacySub = {
      id: "sub_legacy",
      user_id: "uid_123456",
      score: 7.5,
      duration_seconds: 1800,
      violations: [{ type: "tab_switch" }],
      breakdown: {
        multiple_choice: { earned: 2.5, max: 3.0, count: 12 },
        true_false: { earned: 3.0, max: 4.0, count: 4 },
        short_answer: { earned: 2.0, max: 3.0, count: 6 }
      },
      review: [
        { id: "q1", isCorrect: true },
        { id: "q2", isCorrect: false },
        { id: "q3", is_correct: true }
      ],
      created_at: "2026-12-13T08:00:00.000Z"
    };

    const counts = resolveSubmissionCorrectCounts(legacySub, 22);
    assert.equal(counts.correctCount, 2);
    assert.equal(counts.totalQuestions, 3);

    const row = buildScoreboardExcelRow(
      legacySub,
      0,
      { fullName: "Nguyễn Văn An", username: "hs12a1_01", className: "12A1" },
      22
    );
    assert.equal(row["Đúng trọn câu"], "2/3");
    assert.equal(row["Đúng trọn câu"].includes("undefined"), false);
    assert.equal(row["Mã tài khoản"], "hs12a1_01");
    assert.equal(row["Họ và tên"], "Nguyễn Văn An");
    assert.equal(row["Lớp"], "12A1");
    assert.equal(row["Điểm Phần I"], 2.5);
    assert.equal(row["Điểm Phần II"], 3);
    assert.equal(row["Điểm Phần III"], 2);
    assert.equal(row["Tổng điểm (thang 10)"], 7.5);
    assert.equal(row["Thời gian làm (phút)"], 30);
    assert.equal(row["Số vi phạm"], 1);

    // Modern submission with denormalized student identity fields
    const modernSub = {
      id: "sub_modern",
      user_id: "uid_999",
      student_name: "Trần Thị Bình",
      student_username: "hs12a1_02",
      student_class: "12A1",
      correct_count: 18,
      total_questions: 22,
      score: 9.25,
      duration_seconds: 2400,
      violation_count: 0,
      created_at: "2026-12-13T08:30:00.000Z"
    };
    const modernRow = buildScoreboardExcelRow(modernSub, 1, {}, 22);
    assert.equal(modernRow["Đúng trọn câu"], "18/22");
    assert.equal(modernRow["Họ và tên"], "Trần Thị Bình");
    assert.equal(modernRow["Lớp"], "12A1");

    // Empty legacy submission still avoids undefined/undefined
    const emptySub = { id: "sub_empty", user_id: "uid_0", score: 0 };
    const emptyRow = buildScoreboardExcelRow(emptySub, 2, {}, 10);
    assert.equal(emptyRow["Đúng trọn câu"], "0/10");
    assert.equal(emptyRow["Đúng trọn câu"].includes("undefined"), false);

    const stats = computeScoreboardStats([legacySub, modernSub]);
    assert.equal(stats.total_submissions, 2);
    assert.equal(stats.avg_score, 8.38);
    assert.equal(stats.max_score, 9.25);
    assert.equal(stats.min_score, 7.5);

    passed++;
  }

  console.log(`bulkUsersAndScoreboard.test.mjs: ${passed} test suites passed.`);
}

runTests();
