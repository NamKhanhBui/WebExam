import assert from "node:assert/strict";
import JSZip from "jszip";
import { extractFromDocxBuffer } from "../src/utils/examFileExtractor.js";
import { parseExamDocument } from "../src/utils/examImportParser.js";
import { splitQuestionForStorage } from "../api/_examLogic.js";

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function wP(text) {
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function wTbl(rows) {
  const trs = rows
    .map(
      (row) =>
        `<w:tr>${row
          .map((cell) => {
            const parts = String(cell).split("\n");
            const ps = parts.map((p) => wP(p)).join("");
            return `<w:tc>${ps}</w:tc>`;
          })
          .join("")}</w:tr>`
    )
    .join("");
  return `<w:tbl>${trs}</w:tbl>`;
}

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

  // =========================================================================
  // SUITE 1: Đề Tiếng Anh THPT 2026 — Mã đề 1134 (40 câu, 5 ngữ liệu, bảng 4 cặp cột, LỜI GIẢI THAM KHẢO)
  // =========================================================================
  {
    const answerKeyEng = [
      "A", "A", "C", "D", "D", "A", "B", "A", "A", "B",
      "A", "D", "C", "A", "C", "A", "C", "D", "D", "A",
      "A", "D", "B", "A", "B", "A", "C", "C", "D", "D",
      "D", "B", "A", "C", "B", "D", "B", "D", "B", "B"
    ];

    const parts = [
      wP("thuvienhoclieu.com"),
      wP("BỘ GIÁO DỤC VÀ ĐÀO TẠO — KỲ THI TỐT NGHIỆP TRUNG HỌC PHỔ THÔNG NĂM 2026"),
      wP("Môn thi: TIẾNG ANH — Mã đề: 1134"),
      // Passage 1 (Q1-8): NO "following" before "passage"!
      wP("Read the passage and mark the letter A, B, C or D on your answer sheet to indicate the best answer to each of the following questions from 1 to 8."),
      wP("For most undergraduates today, opening a laptop at the start of a lecture has become as automatic as sitting down.")
    ];
    for (let i = 1; i <= 8; i++) {
      parts.push(wP(`Question ${i}. Sample reading question ${i}?`));
      parts.push(wP(`A. optA${i}   B. optB${i}   C. optC${i}   D. optD${i}`));
    }
    // Passage 2 (Q9-18): NO "following"
    parts.push(wP("Read the passage and mark the letter A, B, C or D on your answer sheet to indicate the best answer to each of the following questions from 9 to 18."));
    parts.push(wP("It is important to stress that environmental services have costs, even when they are produced without any human input."));
    for (let i = 9; i <= 18; i++) {
      parts.push(wP(`Question ${i}. Environmental question ${i}?`));
      parts.push(wP(`A. envA${i}   B. envB${i}   C. envC${i}   D. envD${i}`));
    }
    // Leaflet (Q19-24): inline blank questions
    parts.push(wP("Read the following leaflet and mark the letter A, B, C or D on your answer sheet to indicate the option that best fits each of the numbered blanks from 19 to 24."));
    parts.push(wP("GREEN HANDS, CLEAN LAND — The theme for Green Week 2026 puts (19) ____ on the role of our community."));
    for (let i = 19; i <= 24; i++) {
      parts.push(wP(`Question ${i}. A. leafA${i}   B. leafB${i}   C. leafC${i}   D. leafD${i}`));
    }
    // Arrangement (Q25-29): standalone instruction + a..e sub-items + A..D options
    parts.push(wP("Mark the letter A, B, C or D on your answer sheet to indicate the best arrangement of utterances or sentences to make a cohesive and coherent exchange or text in each of the following questions from 25 to 29."));
    for (let i = 25; i <= 29; i++) {
      parts.push(wP(`Question ${i}.`));
      parts.push(wP("a. First sentence."));
      parts.push(wP("b. Second sentence."));
      parts.push(wP("c. Third sentence."));
      parts.push(wP("d. Fourth sentence."));
      parts.push(wP("e. Fifth sentence."));
      parts.push(wP("A. d - e - b - c - a   B. d - b - c - a - e   C. d - c - e - a - b   D. d - a - e - b - c"));
    }
    // Passage (Q30-34)
    parts.push(wP("Read the following passage and mark the letter A, B, C or D on your answer sheet to indicate the option that best fits each of the numbered blanks from 30 to 34."));
    parts.push(wP("Among the many paradoxes surrounding money, one deserves particular attention."));
    for (let i = 30; i <= 34; i++) {
      parts.push(wP(`Question ${i}.`));
      parts.push(wP(`A. moneyA${i}`));
      parts.push(wP(`B. moneyB${i}`));
      parts.push(wP(`C. moneyC${i}`));
      parts.push(wP(`D. moneyD${i}`));
    }
    // Flyer (Q35-40)
    parts.push(wP("Read the following flyer and mark the letter A, B, C or D on your answer sheet to indicate the option that best fits each of the numbered blanks from 35 to 40."));
    parts.push(wP("LET'S WARM THEIR HEARTS! Please (35) ____ out your old winter clothes by size."));
    for (let i = 35; i <= 40; i++) {
      parts.push(wP(`Question ${i}. A. flyA${i}   B. flyB${i}   C. flyC${i}   D. flyD${i}`));
    }
    parts.push(wP("-------------------- THE END --------------------"));
    parts.push(wP("Thí sinh không được sử dụng tài liệu;"));
    parts.push(wP("Giám thị không giải thích gì thêm."));
    parts.push(wP("ĐÁP ÁN THAM KHẢO"));

    // 4-pair-column vertical answer table exactly like Page 5
    const engTableRows = [
      ["Câu", "Đáp án", "Câu", "Đáp án", "Câu", "Đáp án", "Câu", "Đáp án"]
    ];
    for (let r = 0; r < 10; r++) {
      engTableRows.push([
        String(r + 1), answerKeyEng[r],
        String(r + 11), answerKeyEng[r + 10],
        String(r + 21), answerKeyEng[r + 20],
        String(r + 31), answerKeyEng[r + 30]
      ]);
    }
    parts.push(wTbl(engTableRows));

    parts.push(wP("LỜI GIẢI THAM KHẢO"));
    for (let i = 1; i <= 40; i++) {
      parts.push(wP(`Câu ${i}. Chọn ${answerKeyEng[i - 1]}`));
      parts.push(wP(`Giải thích chi tiết cho câu ${i}.`));
    }

    const buf = await buildDocxBuffer(parts.join(""));
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.stats.total, 40, `Expected 40 English questions, got ${parsed.stats.total}`);
    assert.equal(parsed.stats.mc, 40);
    assert.equal(parsed.stats.detectedAnswers, 40, `Expected 40/40 answers, got ${parsed.stats.detectedAnswers}`);
    assert.equal(parsed.stats.missingAnswers, 0);

    // Verify passages attached to Q1-8, Q9-18, Q19-24, Q30-34, Q35-40 and NOT to Q25-29
    assert.ok(parsed.questions[0].passage?.includes("opening a laptop"), "Q1 must have Passage 1");
    assert.ok(parsed.questions[8].passage?.includes("environmental services"), "Q9 must have Passage 2");
    assert.ok(parsed.questions[18].passage?.includes("GREEN HANDS"), "Q19 must have Leaflet");
    assert.equal(parsed.questions[24].passage, null, "Q25 arrangement must NOT have passage");
    assert.equal(
      parsed.questions[23].options[3].text.includes("Mark the letter"),
      false,
      "Q24 option D must NOT be polluted by Mark the letter instruction"
    );
    assert.ok(parsed.questions[29].passage?.includes("paradoxes surrounding money"), "Q30 must have Passage 4");
    assert.ok(parsed.questions[34].passage?.includes("WARM THEIR HEARTS"), "Q35 must have Flyer");
    assert.equal(
      parsed.questions[39].options[3].text.includes("THE END"),
      false,
      "Q40 option D must NOT contain THE END"
    );

    // Verify all 40 answer keys & explanations match exactly
    for (let i = 0; i < 40; i++) {
      const q = parsed.questions[i];
      const chosen = q.options.find((o) => o.is_correct)?.code;
      assert.equal(chosen, answerKeyEng[i], `Q${i + 1} expected ${answerKeyEng[i]}, got ${chosen}`);
      assert.ok(q.explanation?.includes(`Giải thích chi tiết cho câu ${i + 1}`), `Q${i + 1} missing explanation`);
      // Verify Exam storage split & security
      const { publicQuestion, answerKey } = splitQuestionForStorage(q, `en_${i + 1}`, i + 1);
      assert.equal(publicQuestion.options.length, 4);
      assert.equal(answerKey.options_key.filter((o) => o.is_correct).length, 1);
    }

    passed++;
  }

  // =========================================================================
  // SUITE 2: Đề Toán THPT 2026 — Mã đề 0103 (12 P.I + 4 P.II + 6 P.III = 22 câu)
  // =========================================================================
  {
    const p1Keys = ["D", "B", "C", "C", "B", "C", "B", "A", "C", "D", "A", "A"];
    const p2Keys = [
      [true, false, true, true],
      [true, true, false, false],
      [true, true, false, false],
      [true, true, true, false]
    ];
    const p3Keys = ["1856", "1275", "5,91", "1152", "1990", "7,35"];

    const parts = [
      wP("BỘ GIÁO DỤC VÀ ĐÀO TẠO — KỲ THI TỐT NGHIỆP THPT NĂM 2026 — Môn thi: TOÁN — Mã đề: 0103"),
      wP("PHẦN I: Thí sinh trả lời từ câu 1 đến câu 12. Mỗi câu hỏi thí sinh chỉ chọn một phương án.")
    ];
    for (let i = 1; i <= 12; i++) {
      parts.push(wP(`Câu ${i}. Nội dung câu hỏi Toán Phần I số ${i}.`));
      parts.push(wP(`A. ${i}   B. ${i + 1}   C. ${i + 2}   D. ${i + 3}`));
    }
    parts.push(wP("PHẦN II: Thí sinh trả lời từ câu 1 đến câu 4. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai."));
    for (let i = 1; i <= 4; i++) {
      parts.push(wP(`Câu ${i}. Bài toán thực tế Đúng/Sai số ${i}.`));
      parts.push(wP(`a) Mệnh đề a của câu ${i}.`));
      parts.push(wP(`b) Mệnh đề b của câu ${i}.`));
      parts.push(wP(`c) Mệnh đề c của câu ${i}.`));
      parts.push(wP(`d) Mệnh đề d của câu ${i}.`));
    }
    parts.push(wP("PHẦN III: Thí sinh trả lời từ câu 1 đến câu 6."));
    for (let i = 1; i <= 6; i++) {
      parts.push(wP(`Câu ${i}. Bài toán trả lời ngắn số ${i}. Giá trị bằng bao nhiêu?`));
    }

    parts.push(wP("-------------------- HẾT --------------------"));
    parts.push(wP("ĐÁP ÁN THAM KHẢO"));
    parts.push(wP("Phần I"));
    // Simulate wrapped cell "1\n1" for 11 just like Page 5!
    parts.push(
      wTbl([
        ["Câu", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "1\n1", "12"],
        ["Đáp án", ...p1Keys]
      ])
    );
    parts.push(wP("Phần II"));
    parts.push(
      wTbl([
        ["Câu", "a)", "b\n)", "c)", "d)"],
        ["Câu 1", "Đ", "S", "Đ", "Đ"],
        ["Câu 2", "Đ", "Đ", "S", "S"],
        ["Câu 3", "Đ", "Đ", "S", "S"],
        ["Câu 4", "Đ", "Đ", "Đ", "S"]
      ])
    );
    parts.push(wP("Phần III"));
    // Simulate wrapped cell "199\n0" for 1990 just like Page 5!
    parts.push(
      wTbl([
        ["Câu", "1", "2", "3", "4", "5", "6"],
        ["Đáp\nán", "1856", "1275", "5,91", "1152", "199\n0", "7,35"]
      ])
    );

    // Detailed solutions starting directly with PHẦN I -> Câu 1 (no "LỜI GIẢI CHI TIẾT" heading!)
    parts.push(wP("PHẦN I"));
    for (let i = 1; i <= 12; i++) {
      parts.push(wP(`Câu ${i}`));
      parts.push(wP(`Lời giải Toán Phần I câu ${i}. Chọn ${p1Keys[i - 1]}.`));
    }
    parts.push(wP("PHẦN II"));
    for (let i = 1; i <= 4; i++) {
      parts.push(wP(`Câu ${i}`));
      parts.push(wP(`Lời giải Toán Phần II câu ${i}.`));
    }
    parts.push(wP("PHẦN III"));
    for (let i = 1; i <= 6; i++) {
      parts.push(wP(`Câu ${i}`));
      parts.push(wP(`Lời giải Toán Phần III câu ${i}. Đáp án: ${p3Keys[i - 1]}.`));
    }

    const buf = await buildDocxBuffer(parts.join(""));
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.stats.total, 22, `Expected 22 Math questions, got ${parsed.stats.total}`);
    assert.equal(parsed.stats.mc, 12);
    assert.equal(parsed.stats.tf, 4);
    assert.equal(parsed.stats.sa, 6);
    assert.equal(parsed.stats.detectedAnswers, 22, `Expected 22/22 answers, got ${parsed.stats.detectedAnswers}`);
    assert.equal(parsed.stats.missingAnswers, 0);

    // Verify P.I (including Q11 with wrapped "1\n1")
    for (let i = 0; i < 12; i++) {
      const q = parsed.questions[i];
      assert.equal(q.options.find((o) => o.is_correct)?.code, p1Keys[i], `Math P.I Q${i + 1}`);
      assert.ok(q.explanation?.includes(`Lời giải Toán Phần I câu ${i + 1}`), `Math P.I Q${i + 1} explanation`);
    }
    // Verify P.II
    for (let i = 0; i < 4; i++) {
      const q = parsed.questions[12 + i];
      assert.deepEqual(
        q.options.map((o) => o.is_correct),
        p2Keys[i],
        `Math P.II Q${i + 1}`
      );
      assert.ok(q.explanation?.includes(`Lời giải Toán Phần II câu ${i + 1}`), `Math P.II Q${i + 1} explanation`);
    }
    // Verify P.III (including Q5 with wrapped "199\n0" -> "1990")
    for (let i = 0; i < 6; i++) {
      const q = parsed.questions[16 + i];
      assert.equal(q.short_answer, p3Keys[i], `Math P.III Q${i + 1} expected ${p3Keys[i]}, got ${q.short_answer}`);
      assert.ok(q.explanation?.includes(`Lời giải Toán Phần III câu ${i + 1}`), `Math P.III Q${i + 1} explanation`);
    }

    passed++;
  }

  // =========================================================================
  // SUITE 3: Đề 08 Vật lí 11 (18 P.I + 4 P.II + 6 P.III = 28 câu)
  // Kiểm tra: không có dòng HẾT, "ĐÁP ÁN VÀ LỜI GIẢI THAM KHẢO", "I. BẢNG ĐÁP ÁN NHANH",
  // bảng P.I 4 cặp cột có ô trống cuối, bảng P.II chữ "Đúng"/"Sai", bảng P.III nhãn "Đáp số" kèm đơn vị ("0,04 s", "144 cm/s", "0,48 μm"),
  // P.III Câu 4 có mệnh đề a)..d) trong thân câu, và lời giải "II. GIẢI CHI TIẾT PHẦN I – 18 CÂU" / "Câu 1 – Đáp án C."
  // =========================================================================
  {
    const phyP1 = ["C", "A", "B", "C", "C", "D", "A", "B", "C", "B", "B", "B", "D", "A", "B", "A", "B", "B"];
    const phyP2 = [
      [true, true, false, true],
      [true, false, true, true],
      [true, true, true, false],
      [true, false, true, false]
    ];
    const phyP3Expected = ["1", "0,04", "0,8", "3", "144", "0,48"];

    const parts = [
      wP("thuvienhoclieu.com"),
      wP("PHẦN I. CÂU TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN"),
      wP("Thí sinh trả lời từ câu 1 đến câu 18. Mỗi câu hỏi thí sinh chỉ chọn một phương án.")
    ];
    for (let i = 1; i <= 18; i++) {
      parts.push(wP(`Câu ${i}. Nội dung câu hỏi Vật lí Phần I số ${i}.`));
      parts.push(wP(`A. PA ${i}   B. PB ${i}   C. PC ${i}   D. PD ${i}`));
    }
    parts.push(wP("PHẦN II. CÂU HỎI TRẮC NGHIỆM ĐÚNG, SAI"));
    parts.push(wP("Thí sinh trả lời từ câu 1 đến câu 4. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai."));
    for (let i = 1; i <= 4; i++) {
      parts.push(wP(`Câu ${i}. Bài toán Vật lí Đúng/Sai số ${i}.`));
      parts.push(wP(`a) Ý a của câu ${i}.`));
      parts.push(wP(`b) Ý b của câu ${i}.`));
      parts.push(wP(`c) Ý c của câu ${i}.`));
      parts.push(wP(`d) Ý d của câu ${i}.`));
    }
    parts.push(wP("PHẦN III. CÂU TRẮC NGHIỆM YÊU CẦU TRẢ LỜI NGẮN"));
    parts.push(wP("Thí sinh trả lời từ câu 1 đến câu 6."));
    for (let i = 1; i <= 6; i++) {
      if (i === 4) {
        parts.push(wP("Câu 4. Sóng điện từ:"));
        parts.push(wP("a) có tốc độ truyền sóng trong mọi môi trường vật chất đều nhỏ hơn 3.10^8 m/s."));
        parts.push(wP("b) không truyền được trong chân không."));
        parts.push(wP("c) là sự lan truyền trong không gian của điện từ trường biến thiên."));
        parts.push(wP("d) là sóng ngang."));
        parts.push(wP("Trong các phát biểu trên, số phát biểu đúng là bao nhiêu?"));
      } else {
        parts.push(wP(`Câu ${i}. Bài toán Vật lí Trả lời ngắn số ${i}?`));
      }
    }

    // KHÔNG có dòng HẾT — vào thẳng tiêu đề đáp án
    parts.push(wP("ĐÁP ÁN VÀ LỜI GIẢI THAM KHẢO"));
    parts.push(wP("I. BẢNG ĐÁP ÁN NHANH"));
    parts.push(wP("Phần I – Trắc nghiệm nhiều lựa chọn"));
    parts.push(
      wTbl([
        ["Câu", "Đáp án", "Câu", "Đáp án", "Câu", "Đáp án", "Câu", "Đáp án"],
        ["1", "C", "6", "D", "11", "B", "16", "A"],
        ["2", "A", "7", "A", "12", "B", "17", "B"],
        ["3", "B", "8", "B", "13", "D", "18", "B"],
        ["4", "C", "9", "C", "14", "A", "", ""],
        ["5", "C", "10", "B", "15", "B", "", ""]
      ])
    );
    parts.push(wP("Phần II – Trắc nghiệm đúng, sai"));
    parts.push(
      wTbl([
        ["Câu", "a", "b", "c", "d"],
        ["1", "Đúng", "Đúng", "Sai", "Đúng"],
        ["2", "Đúng", "Sai", "Đúng", "Đúng"],
        ["3", "Đúng", "Đúng", "Đúng", "Sai"],
        ["4", "Đúng", "Sai", "Đúng", "Sai"]
      ])
    );
    parts.push(wP("Phần III – Trả lời ngắn"));
    parts.push(
      wTbl([
        ["Câu", "1", "2", "3", "4", "5", "6"],
        ["Đáp số", "1", "0,04 s", "0,8 m", "3", "144 cm/s", "0,48 μm"]
      ])
    );

    parts.push(wP("II. GIẢI CHI TIẾT PHẦN I – 18 CÂU"));
    for (let i = 1; i <= 18; i++) {
      parts.push(wP(`Câu ${i} – Đáp án ${phyP1[i - 1]}. Giải thích Vật lí P.I câu ${i}.`));
    }
    parts.push(wP("III. GIẢI CHI TIẾT PHẦN II – ĐÚNG, SAI"));
    for (let i = 1; i <= 4; i++) {
      parts.push(wP(`Câu ${i}. Phân tích P.II câu ${i}.`));
      parts.push(wP(`a) ${phyP2[i - 1][0] ? "Đúng" : "Sai"}. Chi tiết ý a.`));
      parts.push(wP(`b) ${phyP2[i - 1][1] ? "Đúng" : "Sai"}. Chi tiết ý b.`));
      parts.push(wP(`c) ${phyP2[i - 1][2] ? "Đúng" : "Sai"}. Chi tiết ý c.`));
      parts.push(wP(`d) ${phyP2[i - 1][3] ? "Đúng" : "Sai"}. Chi tiết ý d.`));
    }
    parts.push(wP("IV. GIẢI CHI TIẾT PHẦN III – TRẢ LỜI NGẮN"));
    for (let i = 1; i <= 6; i++) {
      parts.push(wP(`Câu ${i}. Giải thích P.III câu ${i}. Đáp số: ${phyP3Expected[i - 1]}.`));
    }

    // 3a. Word (.docx)
    const buf = await buildDocxBuffer(parts.join(""));
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.stats.total, 28, `Expected 28 Physics questions, got ${parsed.stats.total}`);
    assert.equal(parsed.stats.mc, 18);
    assert.equal(parsed.stats.tf, 4);
    assert.equal(parsed.stats.sa, 6, `Expected 6 SA questions (including Q4 with a..d statements), got ${parsed.stats.sa}`);
    assert.equal(parsed.stats.detectedAnswers, 28, `Expected 28/28 answers, got ${parsed.stats.detectedAnswers}`);
    assert.equal(parsed.stats.missingAnswers, 0);

    for (let i = 0; i < 18; i++) {
      const q = parsed.questions[i];
      assert.equal(q.options.find((o) => o.is_correct)?.code, phyP1[i], `Physics P.I Q${i + 1}`);
      assert.ok(q.explanation?.includes(`Giải thích Vật lí P.I câu ${i + 1}`), `Physics P.I Q${i + 1} explanation`);
    }
    for (let i = 0; i < 4; i++) {
      const q = parsed.questions[18 + i];
      assert.deepEqual(q.options.map((o) => o.is_correct), phyP2[i], `Physics P.II Q${i + 1}`);
    }
    for (let i = 0; i < 6; i++) {
      const q = parsed.questions[22 + i];
      assert.equal(q.short_answer, phyP3Expected[i], `Physics P.III Q${i + 1} expected ${phyP3Expected[i]}, got ${q.short_answer}`);
    }
    assert.ok(parsed.questions[25].text.includes("a) có tốc độ truyền sóng"), "P.III Q4 must keep a)..d) in stem");

    // 3b. PDF plain text lines (không có <w:tbl>)
    const pdfLines = [
      "PHẦN I. CÂU TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN",
      "Câu 1. Chu kì dao động?",
      "A. a   B. b   C. c   D. d",
      "Câu 2. Đồ thị gia tốc?",
      "A. a   B. b   C. c   D. d",
      "PHẦN II. CÂU HỎI TRẮC NGHIỆM ĐÚNG, SAI",
      "Câu 1. Đồ thị động năng:",
      "a) Biên độ 2 cm.",
      "b) Năng lượng 200 mJ.",
      "c) Tần số góc 10 rad/s.",
      "d) Thế năng 50 mJ.",
      "PHẦN III. CÂU TRẮC NGHIỆM YÊU CẦU TRẢ LỜI NGẮN",
      "Câu 1. Tỉ số động năng?",
      "Câu 2. Chu kì riêng?",
      "Câu 3. Khoảng cách tối thiểu?",
      "Câu 4. Sóng điện từ:",
      "a) Ý a.",
      "b) Ý b.",
      "c) Ý c.",
      "d) Ý d.",
      "Số phát biểu đúng là bao nhiêu?",
      "Câu 5. Tốc độ truyền sóng?",
      "Câu 6. Bước sóng ánh sáng?",
      "ĐÁP ÁN VÀ LỜI GIẢI THAM KHẢO",
      "I. BẢNG ĐÁP ÁN NHANH",
      "Phần I – Trắc nghiệm nhiều lựa chọn",
      "1 C 2 A",
      "Phần II – Trắc nghiệm đúng, sai",
      "Câu a b c d",
      "1 Đúng Đúng Sai Đúng",
      "Phần III – Trả lời ngắn",
      "Câu 1 2 3 4 5 6",
      "Đáp số 1 0,04 s 0,8 m 3 144 cm/s 0,48 μm"
    ];
    const parsedPdf = parseExamDocument({ lines: pdfLines, tables: [] });
    assert.equal(parsedPdf.stats.total, 9);
    assert.equal(parsedPdf.stats.detectedAnswers, 9, `PDF Physics expected 9/9 answers, got ${parsedPdf.stats.detectedAnswers}`);
    assert.equal(parsedPdf.questions[0].options.find((o) => o.is_correct)?.code, "C");
    assert.equal(parsedPdf.questions[1].options.find((o) => o.is_correct)?.code, "A");
    assert.deepEqual(parsedPdf.questions[2].options.map((o) => o.is_correct), [true, true, false, true]);
    assert.deepEqual(
      parsedPdf.questions.slice(3).map((q) => q.short_answer),
      ["1", "0,04", "0,8", "3", "144", "0,48"]
    );

    passed++;
  }

  console.log(`realWordExams2026.test.mjs: ${passed} full-exam Word & PDF suites passed.`);
}

runTests().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
