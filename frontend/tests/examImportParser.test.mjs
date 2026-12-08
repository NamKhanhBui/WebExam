import assert from "node:assert/strict";
import fs from "node:fs";
import JSZip from "jszip";
import { parseExamDocument, STYLE_MARKERS } from "../src/utils/examImportParser.js";
import {
  extractDocxXmlContent,
  extractFromDocxBuffer,
  extractFromPdfBuffer
} from "../src/utils/examFileExtractor.js";

const { HL_START, HL_END, UL_START, UL_END, CLR_START, CLR_END, B_START, B_END } = STYLE_MARKERS;

async function runTests() {
  let passed = 0;

  // TEST 1: Dấu sao (*), [x], ✓ trên cả 3 phần GDPT 2018 (kể cả 4 đáp án cùng 1 dòng)
  {
    const res = parseExamDocument({
      lines: [
        "PHẦN I. Trắc nghiệm nhiều phương án lựa chọn",
        "Câu 1: Đạo hàm của hàm số $y = x^2$ là",
        "A. $x$   *B. $2x$   C. $2$   D. $x^3$",
        "Câu 2: Nghiệm của phương trình $x - 3 = 0$ là",
        "A. 1   B. 2   C*. 3   D. 4",
        "Câu 3: Tập xác định của $\\ln x$ là",
        "A. $\\mathbb{R}$",
        "B. $[0; +\\infty)$",
        "C. $(-\\infty; 0)$",
        "[x] D. $(0; +\\infty)$",
        "PHẦN II. Trắc nghiệm đúng sai",
        "Câu 1: Cho hàm số $f(x) = x^2$.",
        "*a) $f(0) = 0$.",
        "b) $f(1) = 2$.",
        "*c) $f(-1) = 1$.",
        "d) Hàm số nghịch biến trên $\\mathbb{R}$.",
        "PHẦN III. Trắc nghiệm trả lời ngắn",
        "Câu 1: Tính $12 \\times 12$.",
        "*144"
      ]
    });

    assert.equal(res.questions.length, 5);
    assert.equal(res.questions[0].options.find((o) => o.is_correct)?.code, "B");
    assert.equal(res.questions[0].options[1].text, "$2x$");
    assert.equal(res.questions[1].options.find((o) => o.is_correct)?.code, "C");
    assert.equal(res.questions[2].options.find((o) => o.is_correct)?.code, "D");
    assert.deepEqual(
      res.questions[3].options.map((o) => o.is_correct),
      [true, false, true, false]
    );
    assert.equal(res.questions[4].short_answer, "144");
    assert.equal(res.stats.missingAnswers, 0);
    passed++;
  }

  // TEST 2: Nhận diện Highlight, Gạch chân, Màu chữ đỏ, và In đậm chọn lọc (Selective Bold)
  {
    const res = parseExamDocument({
      lines: [
        "PHẦN I",
        "Câu 1: Câu có đáp án tô sáng (highlight)",
        `A. Sai 1   B. Sai 2   ${HL_START}C. Đúng highlight${HL_END}   D. Sai 3`,
        "Câu 2: Câu có chữ cái gạch chân",
        `A. 10   ${UL_START}B.${UL_END} 20   C. 30   D. 40`,
        "Câu 3: Câu có đáp án tô màu đỏ",
        `A. M   B. N   C. P   ${CLR_START}D. Q${CLR_END}`,
        "Câu 4: Câu chỉ in đậm duy nhất đáp án A (bị tách run kiểu Word w:rsidR)",
        `${B_START}A${B_END}${B_START}.${B_END} Đúng in đậm   B. Sai   C. Sai   D. Sai`,
        "Câu 5: Câu in đậm TẤT CẢ chữ A. B. C. D. (định dạng đề bình thường -> không được nhận nhầm)",
        `${B_START}A.${B_END} Mười   ${B_START}B.${B_END} Hai mươi   ${B_START}C.${B_END} Ba mươi   ${B_START}D.${B_END} Bốn mươi`,
        "PHẦN II",
        "Câu 1: Mệnh đề có chữ Đúng/Sai được highlight tách âm tiết kiểu PDF",
        `a) Ý một [${HL_START}Đú${HL_END}${HL_START}ng${HL_END} / Sai]`,
        `b) Ý hai [Đúng / ${HL_START}Sai${HL_END}]`,
        `c) Ý ba [${UL_START}Đúng${UL_END} / Sai]`,
        `d) Ý bốn [Đúng / ${CLR_START}Sai${CLR_END}]`
      ]
    });

    assert.equal(res.questions.length, 6);
    assert.equal(res.questions[0].options.find((o) => o.is_correct)?.code, "C");
    assert.equal(res.questions[0].answerSource, "highlight");
    assert.equal(res.questions[1].options.find((o) => o.is_correct)?.code, "B");
    assert.equal(res.questions[2].options.find((o) => o.is_correct)?.code, "D");
    assert.equal(res.questions[3].options.find((o) => o.is_correct)?.code, "A");
    assert.equal(res.questions[3].answerDetected, true);
    // Câu 5 in đậm cả 4 nhãn A, B, C, D -> phải báo answerDetected = false để giáo viên biết
    assert.equal(res.questions[4].answerDetected, false);
    assert.equal(res.questions[4].options.every((o) => o.is_correct === false), true);
    assert.deepEqual(
      res.questions[5].options.map((o) => o.is_correct),
      [true, false, true, false]
    );
    passed++;
  }

  // TEST 3: Bảng đáp án riêng cuối đề (chuẩn Bộ GD&ĐT đánh số lại Câu 1 ở mỗi phần + bảng cột Đúng/Sai)
  {
    const res = parseExamDocument({
      lines: [
        "PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn",
        "Câu 1. Nội dung câu 1 phần I",
        "A. Phương án 1   B. Phương án 2   C. Phương án 3   D. Phương án 4",
        "Câu 2. Nội dung câu 2 phần I",
        "A. Phương án 1   B. Phương án 2   C. Phương án 3   D. Phương án 4",
        "PHẦN II. Câu trắc nghiệm đúng sai",
        "Câu 1. Đề dẫn câu 1 phần II",
        "a) Ý a   b) Ý b   c) Ý c   d) Ý d",
        "Câu 2. Đề dẫn câu 2 phần II",
        "a) Ý a2   b) Ý b2   c) Ý c2   d) Ý d2",
        "PHẦN III. Câu trắc nghiệm trả lời ngắn",
        "Câu 1. Tính khoảng cách (làm tròn đến hàng phần trăm).",
        "Câu 2. Tìm lợi nhuận lớn nhất.",
        "--- HẾT ---",
        "ĐÁP ÁN",
        "Phần I. Câu trắc nghiệm nhiều phương án lựa chọn",
        "Câu   1   2",
        "Đáp án   D   B",
        "Phần II. Câu trắc nghiệm đúng sai",
        "Câu   1   2",
        "Đáp án   a) Đ   a) S",
        "b) Đ   b) Đ",
        "c) S   c) Đ",
        "d) S   d) S",
        "Phần III. Câu trắc nghiệm trả lời ngắn",
        "Câu   1   2",
        "Đáp án   7,35   1990"
      ]
    });

    assert.equal(res.questions.length, 6);
    assert.equal(res.questions[0].options.find((o) => o.is_correct)?.code, "D");
    assert.equal(res.questions[1].options.find((o) => o.is_correct)?.code, "B");
    assert.deepEqual(
      res.questions[2].options.map((o) => o.is_correct),
      [true, true, false, false]
    );
    assert.deepEqual(
      res.questions[3].options.map((o) => o.is_correct),
      [false, true, true, false]
    );
    assert.equal(res.questions[4].short_answer, "7,35");
    assert.equal(res.questions[5].short_answer, "1990");
    assert.equal(res.stats.missingAnswers, 0);
    passed++;
  }

  // TEST 4: Tệp .docx thực tế (nén ZIP với word/document.xml có <w:highlight>, bảng 2x2 McMIX và <w:tbl> Bảng đáp án)
  {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>PHẦN I</w:t></w:r></w:p>
          <w:p><w:r><w:t>Câu 1: Chọn phương án được tô nền vàng trong bảng 2x2:</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>A. Sai</w:t></w:r></w:p></w:tc>
              <w:tc><w:tcPr><w:shd w:fill="FFFF00"/></w:tcPr><w:p><w:r><w:t>B. Đúng tô nền ô</w:t></w:r></w:p></w:tc>
            </w:tr>
            <w:tr>
              <w:tc><w:p><w:r><w:t>C. Sai</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>D. Sai</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
          <w:p><w:r><w:t>Câu 2: Câu đối chiếu qua bảng đáp án cuối file Word:</w:t></w:r></w:p>
          <w:p><w:r><w:t>A. Một</w:t></w:r></w:p>
          <w:p><w:r><w:t>B. Hai</w:t></w:r></w:p>
          <w:p><w:r><w:t>C. Ba</w:t></w:r></w:p>
          <w:p><w:r><w:t>D. Bốn</w:t></w:r></w:p>
          <w:p><w:r><w:t>BẢNG ĐÁP ÁN</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>2.D</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
        </w:body>
      </w:document>`;

    const extractedXml = extractDocxXmlContent(sampleXml);
    assert.ok(extractedXml.lines.length >= 6);

    const zip = new JSZip();
    zip.file("word/document.xml", sampleXml);
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const extractedZip = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extractedZip);

    assert.equal(parsed.questions.length, 2);
    assert.equal(parsed.questions[0].options.find((o) => o.is_correct)?.code, "B");
    assert.equal(parsed.questions[0].answerSource, "highlight");
    assert.equal(parsed.questions[1].options.find((o) => o.is_correct)?.code, "D");
    assert.equal(parsed.questions[1].answerSource, "answer_table");
    passed++;
  }

  // TEST 4B: Công thức Word Equation OMML (<m:oMath> xen kẽ chữ thường) + Bảng đáp án Phần II theo hàng (Câu 1 | Đ | S | Đ | Đ)
  {
    const ommlXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <w:body>
          <w:p><w:r><w:t>PHẦN I</w:t></w:r></w:p>
          <w:p>
            <w:r><w:t>Câu 1. Nghiệm của phương trình </w:t></w:r>
            <m:oMath>
              <m:sSub><m:e><m:r><m:t>log</m:t></m:r></m:e><m:sub><m:r><m:t>3</m:t></m:r></m:sub></m:sSub>
              <m:d><m:e><m:r><m:t>x−1</m:t></m:r></m:e></m:d>
              <m:r><m:t>=1</m:t></m:r>
            </m:oMath>
            <w:r><w:t> là</w:t></w:r>
          </w:p>
          <w:p>
            <w:r><w:t>A. </w:t></w:r><m:oMath><m:r><m:t>x=1</m:t></m:r></m:oMath><w:r><w:t>.</w:t><w:tab/><w:t>B. </w:t></w:r><m:oMath><m:r><m:t>x=2</m:t></m:r></m:oMath><w:r><w:t>.</w:t><w:tab/><w:t>C. </w:t></w:r><m:oMath><m:r><m:t>x=3</m:t></m:r></m:oMath><w:r><w:t>.</w:t><w:tab/><w:t>D. </w:t></w:r><m:oMath><m:r><m:t>x=4</m:t></m:r></m:oMath><w:r><w:t>.</w:t></w:r>
          </w:p>
          <w:p><w:r><w:t>PHẦN II</w:t></w:r></w:p>
          <w:p><w:r><w:t>Câu 1. Vectơ </w:t></w:r><m:oMath><m:acc><m:accPr><m:chr m:val="⃗"/></m:accPr><m:e><m:r><m:t>AB</m:t></m:r></m:e></m:acc></m:oMath><w:r><w:t> thỏa mãn:</w:t></w:r></w:p>
          <w:p><w:r><w:t>a) Ý 1</w:t></w:r></w:p>
          <w:p><w:r><w:t>b) Ý 2</w:t></w:r></w:p>
          <w:p><w:r><w:t>c) Ý 3</w:t></w:r></w:p>
          <w:p><w:r><w:t>d) Ý 4</w:t></w:r></w:p>
          <w:p><w:r><w:t>--- HẾT ---</w:t></w:r></w:p>
          <w:p><w:r><w:t>ĐÁP ÁN THAM KHẢO</w:t></w:r></w:p>
          <w:p><w:r><w:t>Phần I</w:t></w:r></w:p>
          <w:tbl>
            <w:tr><w:tc><w:p><w:r><w:t>Câu</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>Đáp án</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>D</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
          <w:p><w:r><w:t>Phần II</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Câu</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>a)</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>b)</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>c)</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>d)</w:t></w:r></w:p></w:tc>
            </w:tr>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Câu 1</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Đ</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>S</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Đ</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Đ</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
        </w:body>
      </w:document>`;

    const zip = new JSZip();
    zip.file("word/document.xml", ommlXml);
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.questions.length, 2);
    assert.ok(parsed.questions[0].text.includes("log_{3}"), `Expected OMML log_3 in text, got: ${parsed.questions[0].text}`);
    assert.ok(parsed.questions[0].options[3].text.includes("x=4"), `Expected OMML x=4 in option D, got: ${parsed.questions[0].options[3].text}`);
    assert.equal(parsed.questions[0].options.find((o) => o.is_correct)?.code, "D");
    assert.ok(parsed.questions[1].text.includes("\\overrightarrow{AB}"), `Expected OMML vector AB, got: ${parsed.questions[1].text}`);
    assert.deepEqual(
      parsed.questions[1].options.map((o) => o.is_correct),
      [true, false, true, true]
    );
    passed++;
  }

  // TEST 5: Tệp PDF 2 trang thực tế (kiểm thử PDF.js với hình chữ nhật tô nền vàng RGB, Annotation /Highlight, /Underline và trang Bảng đáp án riêng)
  {
    const buildTestPdfBuffer = () => {
      const page1Stream = [
        // Vẽ ô highlight màu vàng dưới phương án "C. 2x" của Câu 1 (x=210..275, y=696..712)
        "q 1 1 0 rg 208 696 70 16 re f Q",
        "BT /F1 11 Tf",
        "1 0 0 1 50 750 Tm (PHAN I. Trac nghiem nhieu phuong an) Tj",
        "1 0 0 1 50 720 Tm (Cau 1: Dao ham cua x^2 la:) Tj",
        "1 0 0 1 50 700 Tm (A. x) Tj",
        "1 0 0 1 130 700 Tm (B. 2) Tj",
        "1 0 0 1 210 700 Tm (C. 2x) Tj",
        "1 0 0 1 290 700 Tm (D. x^3) Tj",
        "1 0 0 1 50 680 Tm (Cau 2: Chon phuong an co PDF Highlight Annotation:) Tj",
        "1 0 0 1 50 660 Tm (A. 10) Tj",
        "1 0 0 1 130 660 Tm (B. 20) Tj",
        "1 0 0 1 210 660 Tm (C. 30) Tj",
        "1 0 0 1 290 660 Tm (D. 40) Tj",
        "1 0 0 1 50 640 Tm (Cau 3: Chon phuong an co PDF Underline Annotation:) Tj",
        "1 0 0 1 50 620 Tm (A. 11) Tj",
        "1 0 0 1 130 620 Tm (B. 22) Tj",
        "1 0 0 1 210 620 Tm (C. 33) Tj",
        "1 0 0 1 290 620 Tm (D. 44) Tj",
        "1 0 0 1 50 600 Tm (Cau 4: Cau lay dap an tu Bang dap an trang 2:) Tj",
        "1 0 0 1 50 580 Tm (A. Mot) Tj",
        "1 0 0 1 130 580 Tm (B. Hai) Tj",
        "1 0 0 1 210 580 Tm (C. Ba) Tj",
        "1 0 0 1 290 580 Tm (D. Bon) Tj",
        "1 0 0 1 50 562 Tm (Cau 5: Cau co phuong an to mau chu do trong PDF:) Tj",
        "1 0 0 1 50 546 Tm (A. Xanh) Tj",
        "1 0 0 rg 1 0 0 1 130 546 Tm (B. Do dung) Tj 0 0 0 rg",
        "1 0 0 1 210 546 Tm (C. Tim) Tj",
        "1 0 0 1 290 546 Tm (D. Vang) Tj",
        "1 0 0 1 50 526 Tm (PHAN II. Trac nghiem dung sai) Tj",
        "1 0 0 1 50 510 Tm (Cau 1: Xet tinh dung sai cua 4 menh de:) Tj",
        "1 0 0 1 50 494 Tm (a\\) Menh de 1) Tj",
        "1 0 0 1 50 478 Tm (b\\) Menh de 2) Tj",
        "1 0 0 1 50 462 Tm (c\\) Menh de 3) Tj",
        "1 0 0 1 50 446 Tm (d\\) Menh de 4) Tj",
        "1 0 0 1 50 420 Tm (PHAN III. Trac nghiem tra loi ngan) Tj",
        "1 0 0 1 50 400 Tm (Cau 1: Gia tri nho nhat cua bieu thuc la bao nhieu?) Tj",
        "ET"
      ].join("\n");

      const page2Stream = [
        "BT /F1 11 Tf",
        "1 0 0 1 50 750 Tm (--- HET ---) Tj",
        "1 0 0 1 50 725 Tm (BANG DAP AN) Tj",
        "1 0 0 1 50 700 Tm (PHAN I) Tj",
        "1 0 0 1 50 680 Tm (4.A) Tj",
        "1 0 0 1 50 650 Tm (PHAN II) Tj",
        "1 0 0 1 50 630 Tm (1: D-S-S-D) Tj",
        "1 0 0 1 50 600 Tm (PHAN III) Tj",
        "1 0 0 1 50 580 Tm (Cau 1: -2,5) Tj",
        "ET"
      ].join("\n");

      const objects = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 9 0 R] >>\nendobj\n",
        "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        `5 0 obj\n<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}\nendstream\nendobj\n`,
        "6 0 obj\n<< /Type /Annot /Subtype /Highlight /Rect [128 656 185 674] /QuadPoints [128 674 185 674 128 656 185 656] >>\nendobj\n",
        "7 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 8 0 R >>\nendobj\n",
        `8 0 obj\n<< /Length ${page2Stream.length} >>\nstream\n${page2Stream}\nendstream\nendobj\n`,
        "9 0 obj\n<< /Type /Annot /Subtype /Underline /Rect [288 616 345 634] /QuadPoints [288 634 345 634 288 616 345 616] >>\nendobj\n"
      ];

      let pdf = "%PDF-1.4\n";
      const offsets = [0];
      for (const obj of objects) {
        offsets.push(Buffer.byteLength(pdf, "utf8"));
        pdf += obj;
      }
      const xrefOffset = Buffer.byteLength(pdf, "utf8");
      pdf += `xref\n0 ${objects.length + 1}\n`;
      pdf += "0000000000 65535 f \n";
      for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
      }
      pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
      const buf = Buffer.from(pdf, "utf8");
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    };

    const extractedPdf = await extractFromPdfBuffer(buildTestPdfBuffer());
    const parsedPdf = parseExamDocument(extractedPdf);

    assert.equal(parsedPdf.stats.total, 7);
    assert.equal(parsedPdf.stats.mc, 5);
    assert.equal(parsedPdf.stats.tf, 1);
    assert.equal(parsedPdf.stats.sa, 1);
    assert.equal(parsedPdf.stats.missingAnswers, 0);
    // Câu 1: tô nền vàng bằng path operator list -> C
    assert.equal(parsedPdf.questions[0].options.find((o) => o.is_correct)?.code, "C");
    assert.equal(parsedPdf.questions[0].answerSource, "highlight");
    // Câu 2: PDF /Highlight annotation -> B
    assert.equal(parsedPdf.questions[1].options.find((o) => o.is_correct)?.code, "B");
    assert.equal(parsedPdf.questions[1].answerSource, "highlight");
    // Câu 3: PDF /Underline annotation -> D
    assert.equal(parsedPdf.questions[2].options.find((o) => o.is_correct)?.code, "D");
    assert.equal(parsedPdf.questions[2].answerSource, "style");
    // Câu 4: Bảng đáp án trang 2 -> A
    assert.equal(parsedPdf.questions[3].options.find((o) => o.is_correct)?.code, "A");
    assert.equal(parsedPdf.questions[3].answerSource, "answer_table");
    // Câu 5: Chữ tô màu đỏ trực tiếp trong PDF (1 0 0 rg) -> B
    assert.equal(parsedPdf.questions[4].options.find((o) => o.is_correct)?.code, "B");
    assert.equal(parsedPdf.questions[4].answerSource, "style");
    // Phần II Câu 1: D-S-S-D
    assert.deepEqual(
      parsedPdf.questions[5].options.map((o) => o.is_correct),
      [true, false, false, true]
    );
    // Phần III Câu 1: -2,5
    assert.equal(parsedPdf.questions[6].short_answer, "-2,5");
    passed++;
  }

  // TEST 6: Tệp PDF thực tế 12 trang (4 trang đầu scan ảnh + 8 trang sau văn bản lời giải Toán 2026)
  if (fs.existsSync("/tmp/de2026.pdf")) {
    const pdfBytes = fs.readFileSync("/tmp/de2026.pdf");
    const ab = pdfBytes.buffer.slice(
      pdfBytes.byteOffset,
      pdfBytes.byteOffset + pdfBytes.byteLength
    );
    const extractedPdf = await extractFromPdfBuffer(ab);
    assert.equal(extractedPdf.pdfMeta.totalPages, 12);
    assert.equal(extractedPdf.pdfMeta.scannedPages, 4);
    assert.equal(extractedPdf.pdfMeta.textPages, 8);

    const parsedPdf = parseExamDocument(extractedPdf);
    assert.equal(parsedPdf.stats.tf, 4);
    assert.ok(parsedPdf.stats.detectedAnswers >= 6);
    passed++;
  }

  // TEST 7: Đề Tiếng Anh có nhiều đoạn văn đọc hiểu (Reading Passage / Advertisement) trước Câu 1 và giữa đề
  {
    const res = parseExamDocument({
      lines: [
        "BỘ GIÁO DỤC VÀ ĐÀO TẠO",
        "Read the following passage and mark the letter A, B, C or D on your answer sheet to indicate the best answer to each of the following questions from 1 to 2.",
        "Laptops have become common in university classrooms. Many students believe typing notes is faster.",
        "However, researchers tracked two groups of undergraduates and found handwriting improves recall.",
        "Question 1. In paragraph 1, the writer is ______.",
        "A. warning against a common habit   B. questioning laptops   C. arguing in favour   D. contrasting methods",
        "Question 2. The word tracked in paragraph 2 is closest in meaning to ______.",
        "A. examined   B. represented   C. controlled   D. copied",
        "Read the following advertisement and mark the letter A, B, C or D to indicate the option that best fits each of the numbered blanks from 3 to 4.",
        "JOIN OUR GREEN CLUB! We organize weekly clean-up events (3) ______ local parks.",
        "Question 3. A. in   B. on   C. at   D. by",
        "Question 4. A. help   B. helps   C. helping   D. helped",
        "--- HẾT ---",
        "BẢNG ĐÁP ÁN",
        "1.A  2.A  3.A  4.C"
      ]
    });

    assert.equal(res.questions.length, 4);
    assert.ok(res.questions[0].passage?.includes("Laptops have become common"), "Passage 1 missing on Q1");
    assert.equal(res.questions[0].passage, res.questions[1].passage, "Q1 and Q2 should share Passage 1");
    assert.ok(!res.questions[1].options[3].text.includes("JOIN OUR GREEN CLUB"), "Q2 option D must not swallow Passage 2");
    assert.ok(res.questions[2].passage?.includes("JOIN OUR GREEN CLUB"), "Passage 2 missing on Q3");
    assert.equal(res.questions[2].passage, res.questions[3].passage, "Q3 and Q4 should share Passage 2");
    assert.equal(res.stats.missingAnswers, 0);
    passed++;
  }

  console.log(`ALL_PARSER_TESTS_PASSED (${passed} suites)`);
}

runTests().catch((err) => {
  console.error("TEST_FAILED:", err);
  process.exit(1);
});
