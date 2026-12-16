import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  tokenizeInlineFormatting,
  hasRichFormatting,
  applyInlineFormatToSelection
} from "../src/utils/inlineFormat.js";
import { extractFromDocxBuffer } from "../src/utils/examFileExtractor.js";
import { parseExamDocument, STYLE_MARKERS } from "../src/utils/examImportParser.js";

const { B_START, B_END, UL_START, UL_END, HL_START, HL_END } = STYLE_MARKERS;

async function buildDocxBuffer(bodyInnerXml) {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>${bodyInnerXml}</w:body>
</w:document>`;
  const zip = new JSZip();
  zip.file("word/document.xml", xml);
  return zip.generateAsync({ type: "arraybuffer" });
}

async function runTests() {
  let passed = 0;

  // TEST 1: tokenizeInlineFormatting cơ bản (in đậm, gạch chân, lồng nhau cả 2 chiều)
  {
    const t1 = tokenizeInlineFormatting("The word **fictitious** in paragraph 2 mostly means ______.");
    assert.deepEqual(t1, [
      { type: "text", value: "The word " },
      { type: "bold", children: [{ type: "text", value: "fictitious" }] },
      { type: "text", value: " in paragraph 2 mostly means ______." }
    ]);

    const t2 = tokenizeInlineFormatting("created a **<u>fictitious</u>** profile and **<u>band-aid</u>** solution.");
    assert.deepEqual(t2, [
      { type: "text", value: "created a " },
      {
        type: "bold",
        children: [{ type: "underline", children: [{ type: "text", value: "fictitious" }] }]
      },
      { type: "text", value: " profile and " },
      {
        type: "bold",
        children: [{ type: "underline", children: [{ type: "text", value: "band-aid" }] }]
      },
      { type: "text", value: " solution." }
    ]);

    const t3 = tokenizeInlineFormatting("<u>**Whether heavier fines can achieve this.**</u>");
    assert.deepEqual(t3, [
      {
        type: "underline",
        children: [
          { type: "bold", children: [{ type: "text", value: "Whether heavier fines can achieve this." }] }
        ]
      }
    ]);

    // Sửa lỗi thiếu dấu cách giữa "The word" và từ in đậm/gạch chân (VD: "The word**<u>fictitious</u>**", "The word**<u>it</u>**")
    // nhưng vẫn giữ nguyên gạch chân chữ cái trong từ phát âm (VD: "c<u>a</u>t")
    const glued = tokenizeInlineFormatting("The word**<u>fictitious</u>** in paragraph 2 mostly means ______.");
    assert.deepEqual(glued, [
      { type: "text", value: "The word " },
      {
        type: "bold",
        children: [{ type: "underline", children: [{ type: "text", value: "fictitious" }] }]
      },
      { type: "text", value: " in paragraph 2 mostly means ______." }
    ]);

    const phonics = tokenizeInlineFormatting("c<u>a</u>t");
    assert.deepEqual(phonics, [
      { type: "text", value: "c" },
      { type: "underline", children: [{ type: "text", value: "a" }] },
      { type: "text", value: "t" }
    ]);
    passed++;
  }

  // TEST 2: An toàn với công thức LaTeX, chỗ trống ______, thẻ HTML lạ (chống XSS) và ký tự chưa đóng
  {
    // Không đụng ** bên trong công thức toán $...$
    const mathSafe = tokenizeInlineFormatting("Tính $a**b + 1$ và **giá trị $x > 0$**.");
    assert.deepEqual(mathSafe, [
      { type: "text", value: "Tính $a**b + 1$ và " },
      { type: "bold", children: [{ type: "text", value: "giá trị $x > 0$" }] },
      { type: "text", value: "." }
    ]);

    // Chỗ trống nhiều dấu gạch dưới ______ không bao giờ bị nhầm thành underline
    const blanks = tokenizeInlineFormatting("All residents are reminded that, (24) ______ of next Monday.");
    assert.deepEqual(blanks, [
      { type: "text", value: "All residents are reminded that, (24) ______ of next Monday." }
    ]);

    // Thẻ HTML lạ (<script>, <img>) phải giữ nguyên dạng text thuần
    const xss = tokenizeInlineFormatting("Test <script>alert(1)</script> and **safe**.");
    assert.deepEqual(xss, [
      { type: "text", value: "Test <script>alert(1)</script> and " },
      { type: "bold", children: [{ type: "text", value: "safe" }] },
      { type: "text", value: "." }
    ]);

    // Ký tự ** hoặc <u> mở nhưng không đóng phải fallback về text thường
    const unclosed = tokenizeInlineFormatting("Unclosed **bold and <u>underline text");
    assert.deepEqual(unclosed, [{ type: "text", value: "Unclosed **bold and <u>underline text" }]);

    assert.equal(hasRichFormatting("Plain text ______"), false);
    assert.equal(hasRichFormatting("The word **fictitious** means"), true);
    assert.equal(hasRichFormatting("The <u>underlined sentence</u>"), true);
    assert.equal(hasRichFormatting("Cho $x^2 + 1$"), true);
    passed++;
  }

  // TEST 3: Nhập tệp Word (.docx) đề Tiếng Anh có từ in đậm + gạch chân trong đoạn văn và câu hỏi
  {
    const docxXml = [
      `<w:p><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t xml:space="preserve">Read the passage and mark the letter A, B, C or D on your answer sheet to indicate the best answer to each of the following questions from 6 to 9.</w:t></w:r></w:p>`,
      // Đoạn văn có từ "fictitious" in đậm + gạch chân, "band-aid" in đậm + gạch chân, "they" chỉ in đậm, và câu paraphrase in đậm + gạch chân
      `<w:p>` +
        `<w:r><w:t xml:space="preserve">Almost 20% of underage users created a </w:t></w:r>` +
        `<w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>fictitious</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve"> profile to mask their identity. Some described it as a </w:t></w:r>` +
        `<w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>band-</w:t></w:r>` +
        `<w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>aid</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve"> solution. What </w:t></w:r>` +
        `<w:r><w:rPr><w:b/></w:rPr><w:t>they</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve"> demand is clear. </w:t></w:r>` +
        `<w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>Whether heavier fines work remains an open issue.</w:t></w:r>` +
      `</w:p>`,
      // Câu 6: in đậm từ trong đề câu hỏi + phương án đúng được gạch chân (KHÔNG được rò rỉ <u> vào option text!)
      `<w:p>` +
        `<w:r><w:rPr><w:b/></w:rPr><w:t>Question 6. </w:t></w:r>` +
        `<w:r><w:t xml:space="preserve">The word </w:t></w:r>` +
        `<w:r><w:rPr><w:b/></w:rPr><w:t>fictitious</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve"> in paragraph 1 mostly means ______.</w:t></w:r>` +
      `</w:p>`,
      `<w:p>` +
        `<w:r><w:t xml:space="preserve">A. absurd   </w:t></w:r>` +
        `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B. not real</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve">   C. common   D. not high</w:t></w:r>` +
      `</w:p>`,
      // Câu 7: từ in đậm dính liền chữ trước trong Word (lỗi gõ thực tế như "wordfictitious" hoặc run cạnh nhau)
      `<w:p>` +
        `<w:r><w:rPr><w:b/></w:rPr><w:t>Question 7.</w:t></w:r>` +
        `<w:r><w:t xml:space="preserve"> The word </w:t></w:r>` +
        `<w:r><w:rPr><w:b/></w:rPr><w:t> band-aid </w:t></w:r>` +
        `<w:r><w:t xml:space="preserve">in paragraph 1 is OPPOSITE in meaning to ______.</w:t></w:r>` +
      `</w:p>`,
      `<w:p><w:r><w:t>A. creative   B. possible   *C. complete   D. urgent</w:t></w:r></w:p>`
    ].join("");

    const buf = await buildDocxBuffer(docxXml);
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument({ lines: extracted.lines, tables: extracted.tables });

    assert.equal(parsed.questions.length, 2);

    const q6 = parsed.questions[0];
    assert.ok(q6.passage, "Question 6 must have passage");
    assert.ok(
      q6.passage.includes("**<u>fictitious</u>**") || q6.passage.includes("<u>**fictitious**</u>"),
      `Expected bold+underline fictitious in passage, got: ${q6.passage}`
    );
    assert.ok(
      q6.passage.includes("**<u>band-aid</u>**") || q6.passage.includes("<u>**band-aid**</u>"),
      `Expected coalesced bold+underline band-aid in passage, got: ${q6.passage}`
    );
    assert.ok(q6.passage.includes("**they**"), `Expected bold 'they' in passage, got: ${q6.passage}`);
    assert.ok(
      q6.passage.includes("**<u>Whether heavier fines work remains an open issue.</u>**") ||
        q6.passage.includes("<u>**Whether heavier fines work remains an open issue.**</u>"),
      `Expected bold+underline sentence in passage, got: ${q6.passage}`
    );

    // Đề câu hỏi giữ **fictitious** nhưng đã bỏ tiền tố Question 6.
    assert.equal(q6.text, "The word **fictitious** in paragraph 1 mostly means ______.");
    // Phương án đúng B được nhận diện qua gạch chân NHƯNG text của phương án B không chứa <u> hay **
    const optB = q6.options.find((o) => o.code === "B");
    assert.equal(optB?.is_correct, true);
    assert.equal(optB?.text, "not real");

    // Câu 7: khoảng trắng đầu/cuối run in đậm phải được đẩy ra ngoài **...**
    const q7 = parsed.questions[1];
    assert.equal(q7.text, "The word **band-aid** in paragraph 1 is OPPOSITE in meaning to ______.");
    passed++;
  }

  // TEST 4: Không rò rỉ style marker highlight/color thành chữ rác trong đoạn văn
  {
    const parsed = parseExamDocument({
      lines: [
        "Read the following passage from 1 to 1.",
        `This has ${HL_START}highlighted${HL_END} and ${UL_START}${B_START}incentive${B_END}${UL_END} words.`,
        `Question 1. The word ${B_START}incentive${B_END} is closest in meaning to ______.`,
        "A. responsibility   B. dedication   *C. motivation   D. capacity"
      ]
    });
    assert.equal(parsed.questions.length, 1);
    assert.ok(!parsed.questions[0].passage.includes("⟦"), "No raw style markers allowed");
    assert.ok(
      parsed.questions[0].passage.includes("**<u>incentive</u>**") ||
        parsed.questions[0].passage.includes("<u>**incentive**</u>")
    );
    assert.equal(
      parsed.questions[0].text,
      "The word **incentive** is closest in meaning to ______."
    );
    passed++;
  }

  // TEST 5: Công cụ định dạng nhanh cho giáo viên (applyInlineFormatToSelection — bật/tắt bold, underline, bold+underline)
  {
    const text = "created a fictitious profile";
    const start = text.indexOf("fictitious");
    const end = start + "fictitious".length;

    const bolded = applyInlineFormatToSelection(text, start, end, "bold");
    assert.equal(bolded.value, "created a **fictitious** profile");
    assert.equal(bolded.value.slice(bolded.selectionStart, bolded.selectionEnd), "fictitious");

    // Gọi lại lần nữa trên cùng vùng chọn -> gỡ in đậm (toggle)
    const unbolded = applyInlineFormatToSelection(
      bolded.value,
      bolded.selectionStart,
      bolded.selectionEnd,
      "bold"
    );
    assert.equal(unbolded.value, "created a fictitious profile");

    // Định dạng đậm + gạch chân
    const boldUl = applyInlineFormatToSelection(text, start, end, "bold_underline");
    assert.equal(boldUl.value, "created a **<u>fictitious</u>** profile");

    // Không chọn chữ nào -> chèn mẫu tại con trỏ
    const inserted = applyInlineFormatToSelection("Hello ", 6, 6, "underline");
    assert.equal(inserted.value, "Hello <u>từ gạch chân</u>");
    passed++;
  }

  console.log(`inlineFormattingAndEnglishImport.test.mjs: ${passed} test suites passed.`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
