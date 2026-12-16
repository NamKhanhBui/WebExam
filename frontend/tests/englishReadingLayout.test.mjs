import assert from "node:assert/strict";
import { gradeQuestionsGdpt2018Server } from "../api/_examLogic.js";
import {
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  isEnglishExam,
  extractPassageGroups,
  findPassageGroupForQuestion,
  resolveDisplayedPassageGroup,
  clampSplitRatio,
  resolveAutoSplitReading,
  shuffleArray,
  shuffleQuestionsPreservingPassages,
  shuffleSectionQuestions
} from "../src/utils/englishReadingLayout.js";

// 1. Nhận diện đúng môn Tiếng Anh (chỉ kích hoạt cho môn Tiếng Anh)
assert.equal(isEnglishExam({ subject: "Tiếng Anh" }), true);
assert.equal(isEnglishExam({ subject: "Môn Tiếng Anh" }), true);
assert.equal(isEnglishExam({ subject: "English" }), true);
assert.equal(isEnglishExam({ subject: "Anh văn" }), true);
assert.equal(isEnglishExam({ subject: "Ngoại ngữ" }), true);
assert.equal(isEnglishExam("Tiếng Anh"), true);

assert.equal(isEnglishExam({ subject: "Toán" }), false);
assert.equal(isEnglishExam({ subject: "Vật lí" }), false);
assert.equal(isEnglishExam({ subject: "Lịch sử" }), false);
assert.equal(isEnglishExam({ subject: "Hóa học" }), false);
assert.equal(isEnglishExam({ subject: "" }), false);
assert.equal(isEnglishExam(null), false);

// 2. Gom nhóm các bài đọc liên tiếp (giống đề THPT Tiếng Anh có nhiều bài đọc + câu lẻ xen kẽ)
const sampleEnglishQuestions = [
  { id: "q1", passage: "Read the advertisement about Green Tech...", text: "Question 1" },
  { id: "q2", passage: "Read the advertisement about Green Tech...", text: "Question 2" },
  { id: "q3", passage: "  Read the advertisement about Green Tech...  ", text: "Question 3" },
  { id: "q4", passage: null, text: "Mark the letter A, B, C or D (arrangement)..." },
  { id: "q5", passage: "", text: "Mark the letter A, B, C or D..." },
  { id: "q6", passage: "Read the passage about Urban Gardens...", text: "Question 6" },
  { id: "q7", passage: "Read the passage about Urban Gardens...", text: "Question 7" },
  { id: "q8", passage: "Single question passage", text: "Question 8" }
];

const groups = extractPassageGroups(sampleEnglishQuestions);
assert.equal(groups.length, 3);

assert.equal(groups[0].id, "passage-0");
assert.equal(groups[0].title, "Bài đọc 1");
assert.equal(groups[0].rangeLabel, "Câu 1 – Câu 3");
assert.deepEqual(groups[0].questionIds, ["q1", "q2", "q3"]);
assert.equal(groups[0].firstQuestionId, "q1");

assert.equal(groups[1].id, "passage-1");
assert.equal(groups[1].title, "Bài đọc 2");
assert.equal(groups[1].rangeLabel, "Câu 6 – Câu 7");
assert.deepEqual(groups[1].questionIds, ["q6", "q7"]);
assert.equal(groups[1].firstQuestionId, "q6");

assert.equal(groups[2].id, "passage-2");
assert.equal(groups[2].title, "Bài đọc 3");
assert.equal(groups[2].rangeLabel, "Câu 8");
assert.deepEqual(groups[2].questionIds, ["q8"]);

// Đề không có bài đọc nào
assert.deepEqual(extractPassageGroups([{ id: "a", passage: null }, { id: "b", passage: "   " }]), []);

// 3. Tìm nhóm bài đọc theo questionId
assert.equal(findPassageGroupForQuestion(groups, "q2")?.id, "passage-0");
assert.equal(findPassageGroupForQuestion(groups, "q4"), null);
assert.equal(findPassageGroupForQuestion(groups, "q7")?.id, "passage-1");

// 4. Logic hiển thị bài đọc đang ghim vs tự động theo câu hỏi
// Mặc định (chưa ghim, chưa chọn câu) -> bài đọc đầu tiên
assert.equal(resolveDisplayedPassageGroup({ groups })?.id, "passage-0");

// Tự động chuyển theo câu hỏi đang làm khi không ghim cứng
assert.equal(
  resolveDisplayedPassageGroup({ groups, pinnedPassageId: null, activeQuestionId: "q7" })?.id,
  "passage-1"
);

// Khi đã ghim cứng Bài đọc 1, dù câu đang làm là q7 (Bài đọc 2) vẫn giữ nguyên Bài đọc 1
assert.equal(
  resolveDisplayedPassageGroup({
    groups,
    pinnedPassageId: "passage-0",
    activeQuestionId: "q7"
  })?.id,
  "passage-0"
);

// Khi người dùng bấm tab chọn Bài đọc 3 (chưa ghim cứng) -> hiển thị Bài đọc 3
assert.equal(
  resolveDisplayedPassageGroup({
    groups,
    pinnedPassageId: null,
    selectedPassageId: "passage-2",
    activeQuestionId: "q1"
  })?.id,
  "passage-2"
);

// Câu hỏi không có bài đọc -> fallback về bài đọc đầu tiên
assert.equal(
  resolveDisplayedPassageGroup({ groups, activeQuestionId: "q4" })?.id,
  "passage-0"
);

// 5. Giới hạn tỷ lệ chia màn hình
assert.equal(clampSplitRatio(0.5), 0.5);
assert.equal(clampSplitRatio(0.1), MIN_SPLIT_RATIO);
assert.equal(clampSplitRatio(0.9), MAX_SPLIT_RATIO);
assert.equal(clampSplitRatio(NaN), DEFAULT_SPLIT_RATIO);

// 6. Đảo thứ tự bài đọc & câu hỏi trong đề Tiếng Anh (chỉ đảo câu hỏi trong CÙNG 1 bài đọc)
{
  // Bộ sinh số giả ngẫu nhiên xác định (deterministic PRNG) để test ổn định 100%
  function makeRng(seed) {
    let s = (seed * 2654435761) >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  const engExamQuestions = [
    // Khối câu lẻ (Sắp xếp câu)
    { id: "s1", passage: null, text: "Arrange 1" },
    { id: "s2", passage: "", text: "Arrange 2" },
    { id: "s3", passage: null, text: "Arrange 3" },
    { id: "s4", passage: null, text: "Arrange 4" },
    // Bài đọc 1 (4 câu)
    { id: "p1-1", passage: "Passage One: Australia social media ban...", text: "P1 Q1" },
    { id: "p1-2", passage: "Passage One: Australia social media ban...", text: "P1 Q2" },
    { id: "p1-3", passage: "  Passage One: Australia social media ban...  ", text: "P1 Q3" },
    { id: "p1-4", passage: "Passage One: Australia social media ban...", text: "P1 Q4" },
    // Bài đọc 2 (4 câu)
    { id: "p2-1", passage: "Passage Two: Res nullius and American bison...", text: "P2 Q1" },
    { id: "p2-2", passage: "Passage Two: Res nullius and American bison...", text: "P2 Q2" },
    { id: "p2-3", passage: "Passage Two: Res nullius and American bison...", text: "P2 Q3" },
    { id: "p2-4", passage: "Passage Two: Res nullius and American bison...", text: "P2 Q4" },
    // Bài đọc 3 (3 câu)
    { id: "p3-1", passage: "Passage Three: Parking regulations update...", text: "P3 Q1" },
    { id: "p3-2", passage: "Passage Three: Parking regulations update...", text: "P3 Q2" },
    { id: "p3-3", passage: "Passage Three: Parking regulations update...", text: "P3 Q3" }
  ];

  const originalIds = engExamQuestions.map((q) => q.id);
  const blockOrdersSeen = new Set();
  const p1OrdersSeen = new Set();
  const standaloneOrdersSeen = new Set();

  for (let seed = 1; seed <= 30; seed++) {
    const shuffled = shuffleQuestionsPreservingPassages(engExamQuestions, makeRng(seed));

    // Không làm thay đổi mảng gốc và giữ đủ toàn bộ câu hỏi
    assert.deepEqual(engExamQuestions.map((q) => q.id), originalIds);
    assert.equal(shuffled.length, engExamQuestions.length);
    assert.deepEqual(
      shuffled.map((q) => q.id).sort(),
      [...originalIds].sort()
    );

    // Sau khi đảo, extractPassageGroups PHẢI gom đúng 3 bài đọc liền mạch (không bị xé lẻ hay trộn chéo)
    const shuffledGroups = extractPassageGroups(shuffled);
    assert.equal(shuffledGroups.length, 3, `Seed ${seed}: must still have exactly 3 contiguous passage groups`);

    // Kiểm tra từng bài đọc chỉ chứa đúng tập câu hỏi của bài đọc đó
    for (const grp of shuffledGroups) {
      if (grp.text.startsWith("Passage One:")) {
        assert.deepEqual([...grp.questionIds].sort(), ["p1-1", "p1-2", "p1-3", "p1-4"]);
        p1OrdersSeen.add(grp.questionIds.join(","));
      } else if (grp.text.startsWith("Passage Two:")) {
        assert.deepEqual([...grp.questionIds].sort(), ["p2-1", "p2-2", "p2-3", "p2-4"]);
      } else if (grp.text.startsWith("Passage Three:")) {
        assert.deepEqual([...grp.questionIds].sort(), ["p3-1", "p3-2", "p3-3"]);
      } else {
        assert.fail(`Unexpected passage group: ${grp.text}`);
      }
    }

    // Kiểm tra các câu lẻ không có bài đọc vẫn nằm liền nhau thành 1 khối và có đảo thứ tự
    const standaloneIndices = shuffled
      .map((q, idx) => (!q.passage || !String(q.passage).trim() ? idx : -1))
      .filter((idx) => idx !== -1);
    assert.equal(standaloneIndices.length, 4);
    assert.equal(
      standaloneIndices[standaloneIndices.length - 1] - standaloneIndices[0],
      3,
      `Seed ${seed}: standalone block must remain contiguous`
    );
    standaloneOrdersSeen.add(standaloneIndices.map((idx) => shuffled[idx].id).join(","));

    // Ghi nhận thứ tự các bài (block order)
    const blockSignature = shuffledGroups.map((g) => g.text.slice(0, 12)).join("|") + `@s${standaloneIndices[0]}`;
    blockOrdersSeen.add(blockSignature);
  }

  // Xác nhận thực sự có đảo: thứ tự các bài thay đổi, thứ tự câu trong Bài đọc 1 thay đổi, thứ tự câu lẻ thay đổi
  assert.ok(blockOrdersSeen.size > 5, `Expected multiple block orders, got ${blockOrdersSeen.size}`);
  assert.ok(p1OrdersSeen.size > 5, `Expected multiple internal orders within Passage 1, got ${p1OrdersSeen.size}`);
  assert.ok(standaloneOrdersSeen.size > 5, `Expected multiple internal orders within standalone questions, got ${standaloneOrdersSeen.size}`);

  // Đề không có bài đọc (như Toán/Lý/Hóa) vẫn đảo bình thường toàn bộ câu
  const mathQuestions = [
    { id: "m1", passage: null },
    { id: "m2", passage: null },
    { id: "m3", passage: null },
    { id: "m4", passage: null },
    { id: "m5", passage: null }
  ];
  const mathOrders = new Set();
  for (let seed = 1; seed <= 15; seed++) {
    const out = shuffleQuestionsPreservingPassages(mathQuestions, makeRng(seed));
    assert.equal(out.length, 5);
    mathOrders.add(out.map((q) => q.id).join(","));
  }
  assert.ok(mathOrders.size > 3, "Non-passage exam should shuffle freely");

  // Biên: mảng rỗng & 1 câu & shuffleArray không mutate mảng gốc
  assert.deepEqual(shuffleQuestionsPreservingPassages([]), []);
  assert.deepEqual(shuffleQuestionsPreservingPassages([{ id: "only" }]), [{ id: "only" }]);
  const opts = ["A", "B", "C", "D"];
  const shuffledOpts = shuffleArray(opts, makeRng(42));
  assert.deepEqual(opts, ["A", "B", "C", "D"]);
  assert.deepEqual([...shuffledOpts].sort(), ["A", "B", "C", "D"]);

  // 7. Đảo đầy đủ cả 3 phần GDPT 2018 (Phần I: đảo câu + 4 phương án; Phần II: đảo câu + 4 ý a/b/c/d; Phần III: đảo câu)
  // và kiểm chứng chấm điểm chính xác 100% sau khi đảo ý Đúng/Sai
  const tfQuestions = [
    {
      id: "tf1",
      question_type: "true_false",
      text: "Cho hàm số f(x) = x^2.",
      options: [
        { id: "tf1_a", code: "a", text: "f(0) = 0", is_correct: true },
        { id: "tf1_b", code: "b", text: "f(1) = 2", is_correct: false },
        { id: "tf1_c", code: "c", text: "f(-1) = 1", is_correct: true },
        { id: "tf1_d", code: "d", text: "f(2) = 5", is_correct: false }
      ]
    },
    {
      id: "tf2",
      question_type: "true_false",
      text: "Cho hàm số g(x) = 2x + 1.",
      options: [
        { id: "tf2_a", code: "a", text: "g(0) = 1", is_correct: true },
        { id: "tf2_b", code: "b", text: "g(1) = 3", is_correct: true },
        { id: "tf2_c", code: "c", text: "g(-1) = 0", is_correct: false },
        { id: "tf2_d", code: "d", text: "g(2) = 4", is_correct: false }
      ]
    },
    {
      id: "tf3",
      question_type: "true_false",
      text: "Cho hàm số h(x) = x - 3.",
      options: [
        { id: "tf3_a", code: "a", text: "h(3) = 0", is_correct: true },
        { id: "tf3_b", code: "b", text: "h(0) = -3", is_correct: true },
        { id: "tf3_c", code: "c", text: "h(1) = 2", is_correct: false },
        { id: "tf3_d", code: "d", text: "h(4) = 1", is_correct: true }
      ]
    }
  ];

  const tfQuestionOrders = new Set();
  const tf1StmtOrders = new Set();
  for (let seed = 1; seed <= 25; seed++) {
    const shuffledTf = shuffleSectionQuestions(tfQuestions, "true_false", makeRng(seed));
    assert.equal(shuffledTf.length, 3);
    tfQuestionOrders.add(shuffledTf.map((q) => q.id).join(","));

    const tf1 = shuffledTf.find((q) => q.id === "tf1");
    assert.ok(tf1);
    assert.deepEqual(tf1.options.map((o) => o.code).sort(), ["a", "b", "c", "d"]);
    tf1StmtOrders.add(tf1.options.map((o) => o.code).join(","));

    // Giả lập học sinh trả lời đúng từng ý dựa theo o.code gốc (giống TrueFalseSheet)
    const studentAnswers = {};
    for (const q of shuffledTf) {
      studentAnswers[q.id] = {};
      for (const opt of q.options) {
        studentAnswers[q.id][opt.code] = opt.is_correct;
      }
    }
    const graded = gradeQuestionsGdpt2018Server(tfQuestions, studentAnswers);
    assert.equal(graded.score, 10, `Seed ${seed}: shuffled true/false answers must grade 10/10`);
    assert.equal(graded.raw_earned, 3, `Seed ${seed}: earned points must be 3/3`);
  }
  assert.ok(tfQuestionOrders.size > 2, "Part II true/false questions must shuffle");
  assert.ok(tf1StmtOrders.size > 4, "Part II true/false sub-statements (a-d) must shuffle");

  // Phần III Trả lời ngắn cũng đảo thứ tự câu
  const saQuestions = [
    { id: "sa1", question_type: "short_answer", text: "SA 1", options: [] },
    { id: "sa2", question_type: "short_answer", text: "SA 2", options: [] },
    { id: "sa3", question_type: "short_answer", text: "SA 3", options: [] },
    { id: "sa4", question_type: "short_answer", text: "SA 4", options: [] }
  ];
  const saOrders = new Set();
  for (let seed = 1; seed <= 20; seed++) {
    const out = shuffleSectionQuestions(saQuestions, "short_answer", makeRng(seed));
    assert.equal(out.length, 4);
    saOrders.add(out.map((q) => q.id).join(","));
  }
  assert.ok(saOrders.size > 3, "Part III short_answer questions must shuffle");

  // 8. Tự động nhận diện chia 3 phần khi đến bài đọc, giữ 2 phần khi ở câu không phải bài đọc
  {
    const autoGroups = extractPassageGroups([
      { id: "a1", passage: null },
      { id: "a2", passage: null },
      { id: "r1", passage: "Reading passage 1..." },
      { id: "r2", passage: "Reading passage 1..." },
      { id: "r3", passage: "Reading passage 2..." },
      { id: "r4", passage: "Reading passage 2..." }
    ]);

    // Câu lẻ không phải bài đọc -> giữ 2 phần
    assert.deepEqual(
      resolveAutoSplitReading({ hasEnglishPassages: true, groups: autoGroups, activeQuestionId: "a1" }),
      { isSplitActive: false, activeGroup: null }
    );

    // Chuyển sang câu thuộc Bài đọc 1 -> tự động chia 3 phần với Bài đọc 1
    const s1 = resolveAutoSplitReading({ hasEnglishPassages: true, groups: autoGroups, activeQuestionId: "r1" });
    assert.equal(s1.isSplitActive, true);
    assert.equal(s1.activeGroup?.id, "passage-0");

    // Chuyển sang Bài đọc 2 -> tự động đổi sang Bài đọc 2 (vẫn 3 phần)
    const s2 = resolveAutoSplitReading({ hasEnglishPassages: true, groups: autoGroups, activeQuestionId: "r3" });
    assert.equal(s2.isSplitActive, true);
    assert.equal(s2.activeGroup?.id, "passage-1");

    // Quay lại câu lẻ -> tự động về 2 phần
    const sBack = resolveAutoSplitReading({ hasEnglishPassages: true, groups: autoGroups, activeQuestionId: "a2" });
    assert.equal(sBack.isSplitActive, false);
    assert.equal(sBack.activeGroup, null);

    // Học sinh chủ động bấm "Bỏ ghim" ở Bài đọc 1 -> tạm về 2 phần ở Bài đọc 1, nhưng sang Bài đọc 2 lại tự bật 3 phần
    const sDismissed = resolveAutoSplitReading({
      hasEnglishPassages: true,
      groups: autoGroups,
      activeQuestionId: "r2",
      dismissedPassageId: "passage-0"
    });
    assert.equal(sDismissed.isSplitActive, false);
    assert.equal(sDismissed.activeGroup?.id, "passage-0");

    const sNextAfterDismiss = resolveAutoSplitReading({
      hasEnglishPassages: true,
      groups: autoGroups,
      activeQuestionId: "r4",
      dismissedPassageId: "passage-0"
    });
    assert.equal(sNextAfterDismiss.isSplitActive, true);
    assert.equal(sNextAfterDismiss.activeGroup?.id, "passage-1");

    // Ghim thủ công Bài đọc 1 -> mở 3 phần ngay cả khi dismissedPassageId đang đặt
    const sManualPin = resolveAutoSplitReading({
      hasEnglishPassages: true,
      groups: autoGroups,
      activeQuestionId: "r2",
      pinnedPassageId: "passage-0",
      dismissedPassageId: "passage-0"
    });
    assert.equal(sManualPin.isSplitActive, true);
    assert.equal(sManualPin.activeGroup?.id, "passage-0");
  }
}

console.log("PASS: englishReadingLayout.test.mjs (all assertions passed)");
