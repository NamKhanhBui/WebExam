import assert from "node:assert/strict";
import {
  detectExamSubject,
  validateTeacherExamSubject
} from "../src/utils/examSubjectDetector.js";

// 1. Nhận diện đúng môn Toán từ nội dung câu hỏi (dù tên file chung chung)
const mathQuestions = [
  { text: "Tìm tập xác định của hàm số $y = \\log_2(x - 1)$ và tính đạo hàm $f'(x)$." },
  { text: "Tính tích phân $\\int_0^1 (3x^2 + 1)dx$ và tìm nguyên hàm của hàm số." },
  { text: "Trong không gian Oxyz, viết phương trình mặt phẳng (P) đi qua điểm A và có vectơ pháp tuyến." }
];
const mathDetect = detectExamSubject({ fileName: "de_01.pdf", questions: mathQuestions });
assert.equal(mathDetect.detectedSubject, "Toán");
assert.equal(mathDetect.confidence, "high");

// 2. Nhận diện đúng môn Vật lí từ nội dung câu hỏi
const physicsQuestions = [
  { text: "Một vật dao động điều hòa với tần số góc 10 rad/s. Con lắc lò xo có độ cứng k." },
  { text: "Tính từ thông qua khung dây và suất điện động cảm ứng khi cảm ứng từ biến thiên." },
  { text: "Phản ứng hạt nhân phóng xạ có độ hụt khối và năng lượng liên kết riêng tính theo MeV." }
];
const physicsDetect = detectExamSubject({ fileName: "de_thi.docx", questions: physicsQuestions });
assert.equal(physicsDetect.detectedSubject, "Vật lí");
assert.equal(physicsDetect.confidence, "high");

// 3. Nhận diện đúng môn Tiếng Anh (ngay cả khi tên file giả mạo là de_toan.pdf!)
const englishQuestions = [
  {
    passage:
      "Read the following advertisement and mark the letter A, B, C, or D on your answer sheet to indicate the option that best fits each of the numbered blanks from 1 to 6.",
    text: "Which of the following is closest in meaning to the underlined word in paragraph 2?"
  },
  {
    text: "According to the passage, students should protect the environment because it is important."
  }
];
const englishDetect = detectExamSubject({ fileName: "de_toan_12.pdf", questions: englishQuestions });
assert.equal(englishDetect.detectedSubject, "Tiếng Anh");
assert.equal(englishDetect.confidence, "high");

// 4. Nhận diện đúng Hóa học, Sinh học, Lịch sử, Địa lí, Tin học
assert.equal(
  detectExamSubject({
    questions: [
      { text: "Thủy phân ester trong dung dịch NaOH thu được muối và alcohol. Xác định công thức phân tử." },
      { text: "Cho dung dịch AgNO3 vào glucose thấy phản ứng tráng bạc và kết tủa." }
    ]
  }).detectedSubject,
  "Hóa học"
);

assert.equal(
  detectExamSubject({
    questions: [
      { text: "Quá trình phiên mã và dịch mã từ ADN tạo ra mARN trên nhiễm sắc thể." },
      { text: "Xét phép lai giữa hai cá thể có kiểu gen dị hợp về hai cặp alen phân li độc lập." }
    ]
  }).detectedSubject,
  "Sinh học"
);

assert.equal(
  detectExamSubject({
    questions: [
      { text: "Chiến thắng Điện Biên Phủ năm 1954 và Hiệp định Giơ-ne-vơ trong kháng chiến chống Pháp." },
      { text: "Cách mạng tháng Tám năm 1945 và công cuộc Đổi mới của Đảng Cộng sản Việt Nam." }
    ]
  }).detectedSubject,
  "Lịch sử"
);

assert.equal(
  detectExamSubject({
    questions: [
      { text: "Đặc điểm khí hậu nhiệt đới ẩm gió mùa ở Đồng bằng sông Hồng và Đồng bằng sông Cửu Long." },
      { text: "Dựa vào Atlat Địa lí Việt Nam, xác định vùng trồng cây công nghiệp lâu năm ở Tây Nguyên." }
    ]
  }).detectedSubject,
  "Địa lí"
);

assert.equal(
  detectExamSubject({
    questions: [
      { text: "Trong cơ sở dữ liệu quan hệ, khóa chính và khóa ngoại được truy vấn bằng câu lệnh SQL SELECT ... FROM." },
      { text: "Viết thuật toán bằng ngôn ngữ lập trình Python và thiết kế trang web HTML, CSS." }
    ]
  }).detectedSubject,
  "Tin học"
);

// 5. Giới hạn quyền ra đề của Giáo viên theo bộ môn phụ trách
// Giáo viên Toán ra đề Toán -> CHO PHÉP
const mathTeacherOk = validateTeacherExamSubject({
  assignedSubjects: ["Toán"],
  selectedSubject: "Toán",
  title: "Đề thi thử THPT môn Toán",
  fileName: "de_toan.pdf",
  questions: mathQuestions
});
assert.equal(mathTeacherOk.allowed, true);

// Giáo viên Toán tải đề Vật lí -> CHẶN
const mathTeacherPhysicsBlocked = validateTeacherExamSubject({
  assignedSubjects: ["Toán"],
  selectedSubject: "Toán",
  title: "Đề kiểm tra 12",
  fileName: "de_01.pdf",
  questions: physicsQuestions
});
assert.equal(mathTeacherPhysicsBlocked.allowed, false);
assert.equal(mathTeacherPhysicsBlocked.detection.detectedSubject, "Vật lí");
assert.match(mathTeacherPhysicsBlocked.reason, /Vật lí/);
assert.match(mathTeacherPhysicsBlocked.reason, /Toán/);

// Giáo viên Vật lí tải đề Toán -> CHẶN
const physicsTeacherMathBlocked = validateTeacherExamSubject({
  assignedSubjects: ["Vật lí"],
  selectedSubject: "Vật lí",
  title: "Đề thi thử",
  fileName: "de_thi.pdf",
  questions: mathQuestions
});
assert.equal(physicsTeacherMathBlocked.allowed, false);
assert.equal(physicsTeacherMathBlocked.detection.detectedSubject, "Toán");

// Giáo viên phụ trách 2 môn (Toán, Tin học) tải đề Tin học -> CHO PHÉP & gợi ý chuyển sang Tin học
const multiSubjectTeacher = validateTeacherExamSubject({
  assignedSubjects: ["Toán", "Tin học"],
  selectedSubject: "Toán",
  title: "Đề thi thử THPT Quốc Gia môn Tin học",
  fileName: "de_tin_hoc_12.pdf",
  questions: [
    { text: "Cơ sở dữ liệu, khóa chính, khóa ngoại, ngôn ngữ lập trình Python và HTML, CSS, SQL." }
  ]
});
assert.equal(multiSubjectTeacher.allowed, true);
assert.equal(multiSubjectTeacher.suggestedSubject, "Tin học");

// Admin (assignedSubjects === null) tải bất kỳ môn nào -> CHO PHÉP
const adminCheck = validateTeacherExamSubject({
  assignedSubjects: null,
  selectedSubject: "Toán",
  fileName: "de_ly.pdf",
  questions: physicsQuestions
});
assert.equal(adminCheck.allowed, true);
assert.equal(adminCheck.suggestedSubject, "Vật lí");

console.log("PASS: examSubjectDetector.test.mjs (all subject detection & teacher guard assertions passed)");
