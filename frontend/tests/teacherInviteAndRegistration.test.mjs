import assert from "node:assert/strict";
import {
  normalizeInviteCode,
  generateSchoolSlug,
  generateInviteCode,
  validateInviteCodeRecord,
  validateTeacherRegistrationPayload
} from "../api/_teacherInviteLogic.js";

// Suite 1: Invite code normalization and generation
{
  assert.equal(normalizeInviteCode("  gv thpt nkb 2026!  "), "GV-THPT-NKB-2026");
  assert.equal(normalizeInviteCode("---gv__01---"), "GV01");
  assert.equal(generateSchoolSlug("THPT Nguyễn Khánh Bình"), "THPTNKB");
  assert.equal(generateSchoolSlug("THPT NKB"), "THPTNKB");
  assert.equal(generateSchoolSlug("Chuyên Hà Nội Amsterdam"), "CHNA");

  const auto = generateInviteCode("THPT Khương Đình");
  assert.match(auto, /^GV-THPTKD-[A-Z2-9]{4}$/);
}

// Suite 2: Invite code record validation
{
  const now = Date.parse("2026-12-14T10:00:00Z");

  assert.equal(validateInviteCodeRecord(null, now).ok, false);
  assert.equal(validateInviteCodeRecord(null, now).code, "INVITE_NOT_FOUND");

  assert.equal(
    validateInviteCodeRecord({ active: false, max_uses: 10, used_count: 0 }, now).code,
    "INVITE_INACTIVE"
  );

  assert.equal(
    validateInviteCodeRecord(
      { active: true, expires_at: "2026-12-13T23:59:59Z", max_uses: 0, used_count: 0 },
      now
    ).code,
    "INVITE_EXPIRED"
  );

  assert.equal(
    validateInviteCodeRecord({ active: true, max_uses: 5, used_count: 5 }, now).code,
    "INVITE_EXHAUSTED"
  );

  assert.equal(
    validateInviteCodeRecord(
      { active: true, max_uses: 5, used_count: 4, expires_at: "2026-12-20T23:59:59Z" },
      now
    ).ok,
    true
  );

  assert.equal(
    validateInviteCodeRecord({ active: true, max_uses: 0, used_count: 999 }, now).ok,
    true
  );
}

// Suite 3: Teacher registration payload validation
{
  const valid = validateTeacherRegistrationPayload({
    full_name: "Nguyễn Minh Anh",
    subject: "Toán",
    username: "gvtoan01",
    email: "gvtoan01@thpt.edu.vn",
    password: "secret123",
    invite_code: " gv-thptnkb-2026 "
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.subject, "Toán");
  assert.equal(valid.data.invite_code, "GV-THPTNKB-2026");
  assert.equal(valid.data.usernameLower, "gvtoan01");

  const badSubject = validateTeacherRegistrationPayload({
    full_name: "Nguyễn Minh Anh",
    subject: "Môn không tồn tại",
    username: "gvtoan01",
    email: "gvtoan01@thpt.edu.vn",
    password: "secret123",
    invite_code: "GV-THPTNKB-2026"
  });
  assert.equal(badSubject.ok, false);

  const shortPass = validateTeacherRegistrationPayload({
    full_name: "Nguyễn Minh Anh",
    subject: "Vật lí",
    username: "gvli01",
    email: "gvli01@thpt.edu.vn",
    password: "123",
    invite_code: "GV-THPTNKB-2026"
  });
  assert.equal(shortPass.ok, false);

  const missingCode = validateTeacherRegistrationPayload({
    full_name: "Nguyễn Minh Anh",
    subject: "Hóa học",
    username: "gvhoa01",
    email: "gvhoa01@thpt.edu.vn",
    password: "secret123",
    invite_code: ""
  });
  assert.equal(missingCode.ok, false);
}

console.log("teacherInviteAndRegistration.test.mjs: 3 test suites passed.");
