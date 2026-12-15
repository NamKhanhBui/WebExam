import assert from "node:assert/strict";
import {
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  isEnglishExam,
  extractPassageGroups,
  findPassageGroupForQuestion,
  resolveDisplayedPassageGroup,
  clampSplitRatio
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

console.log("PASS: englishReadingLayout.test.mjs (all assertions passed)");
