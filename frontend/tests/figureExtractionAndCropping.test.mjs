import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  normalizeFigureBox,
  computePaddedCropRect,
  computeCleanCropBoundsFromRowStats,
  isDocxSourceFile,
  canCropFromSourceFile,
  listDocxImagePathsFromZip
} from "../src/utils/examFigureCropper.js";
import { extractFromDocxBuffer } from "../src/utils/examFileExtractor.js";
import { parseExamDocument } from "../src/utils/examImportParser.js";

// Minimal valid 1x1 PNG bytes
const TINY_PNG_BYTES = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0,
  0, 0, 144, 119, 83, 222
]);

async function runTests() {
  // ===============================================================
  // Suite 1: normalizeFigureBox & computePaddedCropRect
  // ===============================================================
  assert.deepEqual(
    normalizeFigureBox({ page: 2, ymin: 100, xmin: 200, ymax: 450, xmax: 800 }),
    { page: 2, ymin: 100, xmin: 200, ymax: 450, xmax: 800 }
  );
  // Reject invalid / tiny / inverted boxes
  assert.equal(normalizeFigureBox(null), null);
  assert.equal(normalizeFigureBox({ page: 0, ymin: 100, xmin: 100, ymax: 300, xmax: 300 }), null);
  assert.equal(normalizeFigureBox({ page: 1, ymin: 500, xmin: 100, ymax: 400, xmax: 300 }), null);
  assert.equal(normalizeFigureBox({ page: 1, ymin: 100, xmin: 100, ymax: 110, xmax: 300 }), null);

  // Padded crop rect with 1.2% margin on 1000x2000 image
  const rect = computePaddedCropRect(
    { page: 1, ymin: 100, xmin: 200, ymax: 400, xmax: 700 },
    1000,
    2000,
    0.012
  );
  assert.deepEqual(rect, {
    sx: 188, // 200 - 12
    sy: 176, // 200 - 24
    sw: 524, // (700 + 12) - 188
    sh: 648 // (800 + 24) - 176
  });

  // Edge clamping to [0..width] and [0..height]
  const edgeRect = computePaddedCropRect(
    { page: 1, ymin: 0, xmin: 0, ymax: 1000, xmax: 1000 },
    800,
    600,
    0.012
  );
  assert.deepEqual(edgeRect, { sx: 0, sy: 0, sw: 800, sh: 600 });

  // ===============================================================
  // Suite 2: DOCX image extraction, small icon filter, WMF fallback,
  //          and 2-column Math/Physics table layout
  // ===============================================================
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/graph1.png"/>
      <Relationship Id="rIdTiny" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/tiny_eq.png"/>
      <Relationship Id="rIdCircuit" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/circuit2.png"/>
      <Relationship Id="rIdWmf" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/legacy3.wmf"/>
    </Relationships>`;

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document
      xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
      xmlns:v="urn:schemas-microsoft-com:vml">
      <w:body>
        <w:p><w:r><w:t>PHẦN I</w:t></w:r></w:p>
        <w:p>
          <w:r><w:t>Câu 1: Cho đồ thị hàm số như hình vẽ bên dưới.</w:t></w:r>
          <w:r>
            <w:drawing>
              <wp:inline><wp:extent cx="200000" cy="150000"/><a:blip r:embed="rIdTiny"/></wp:inline>
            </w:drawing>
          </w:r>
        </w:p>
        <w:p>
          <w:r>
            <w:drawing>
              <wp:inline><wp:extent cx="2400000" cy="1800000"/><a:blip r:embed="rIdImg1"/></wp:inline>
            </w:drawing>
          </w:r>
        </w:p>
        <w:p><w:r><w:t>*A. Đồng biến trên R   B. Nghịch biến   C. Có 2 cực trị   D. Vô nghiệm</w:t></w:r></w:p>

        <w:tbl>
          <w:tr>
            <w:tc>
              <w:p><w:r><w:t>Câu 2: Cho mạch điện như hình vẽ bên phải.</w:t></w:r></w:p>
              <w:p><w:r><w:t>A. 1 A   *B. 2 A</w:t></w:r></w:p>
              <w:p><w:r><w:t>C. 3 A   D. 4 A</w:t></w:r></w:p>
            </w:tc>
            <w:tc>
              <w:p>
                <w:r>
                  <w:drawing>
                    <wp:inline><wp:extent cx="1800000" cy="1200000"/><a:blip r:embed="rIdCircuit"/></wp:inline>
                  </w:drawing>
                </w:r>
              </w:p>
            </w:tc>
          </w:tr>
        </w:tbl>

        <w:p>
          <w:r><w:t>Câu 3: Hình không gian định dạng WMF cũ:</w:t></w:r>
          <w:r>
            <w:pict>
              <v:shape style="width:140pt;height:110pt"><v:imagedata r:id="rIdWmf"/></v:shape>
            </w:pict>
          </w:r>
        </w:p>
        <w:p><w:r><w:t>A. 10   B. 20   *C. 30   D. 40</w:t></w:r></w:p>

        <w:p><w:r><w:t>Câu 4: Câu thuần chữ không có hình vẽ.</w:t></w:r></w:p>
        <w:p><w:r><w:t>A. 1   B. 2   C. 3   *D. 4</w:t></w:r></w:p>
      </w:body>
    </w:document>`;

  const zip = new JSZip();
  zip.file("word/document.xml", docXml);
  zip.file("word/_rels/document.xml.rels", relsXml);
  zip.file("word/media/graph1.png", TINY_PNG_BYTES);
  zip.file("word/media/tiny_eq.png", TINY_PNG_BYTES);
  zip.file("word/media/circuit2.png", TINY_PNG_BYTES);
  zip.file("word/media/legacy3.wmf", Uint8Array.from([1, 2, 3, 4]));

  const buf = await zip.generateAsync({ type: "arraybuffer" });
  const extracted = await extractFromDocxBuffer(buf);
  const parsed = parseExamDocument(extracted);

  assert.equal(parsed.questions.length, 4);

  // Q1: tiny formula image skipped, large graph1.png attached
  assert.ok(parsed.questions[0].localImageBlob instanceof Blob);
  assert.equal(parsed.questions[0].localImageBlob.type, "image/png");
  assert.equal(parsed.questions[0].text.includes("⟦IMG"), false);
  assert.equal(parsed.questions[0].options.find((o) => o.is_correct)?.code, "A");

  // Q2: 2-column table figure attached to Q2, options clean
  assert.ok(parsed.questions[1].localImageBlob instanceof Blob);
  assert.equal(parsed.questions[1].options.length, 4);
  assert.equal(parsed.questions[1].options.find((o) => o.is_correct)?.code, "B");
  assert.equal(parsed.questions[1].options.every((o) => !o.text.includes("⟦IMG")), true);

  // Q3: WMF triggers clean imageNote, no broken blob
  assert.equal(parsed.questions[2].localImageBlob, null);
  assert.ok(parsed.questions[2].imageNote && parsed.questions[2].imageNote.includes("WMF/EMF"));

  // Q4: No leaked figure from Q2/Q3
  assert.equal(parsed.questions[3].localImageBlob, null);
  assert.equal(parsed.questions[3].imageNote, null);

  // Summary count
  assert.equal(parsed.stats.extractedFigures, 2);

  // ===============================================================
  // Suite 3: computeCleanCropBoundsFromRowStats (trim leaked text lines)
  // ===============================================================
  const makeRowStats = (height, fills) => {
    const rows = Array.from({ length: height }, () => ({ count: 0, minX: 1000, maxX: -1 }));
    for (const { y1, y2, minX, maxX, count } of fills) {
      for (let y = y1; y <= y2; y++) {
        rows[y] = { count, minX, maxX };
      }
    }
    return rows;
  };

  // Case 1: Leaked question text above sign table (like Câu 1 screenshot)
  const case1Rows = makeRowStats(300, [
    { y1: 0, y2: 24, minX: 10, maxX: 760, count: 220 }, // leaked top line
    { y1: 60, y2: 280, minX: 20, maxX: 740, count: 160 } // main sign table
  ]);
  const case1Clean = computeCleanCropBoundsFromRowStats(case1Rows, 800, 300);
  assert.ok(case1Clean.sy >= 50 && case1Clean.sy <= 60, `Expected top trimmed near 60, got ${case1Clean.sy}`);
  assert.ok(case1Clean.sy + case1Clean.sh >= 280, "Main table bottom must be preserved");

  // Case 2: Clipped fragment + leaked top line + main variation table + leaked bottom line (Câu 3 screenshot)
  const case2Rows = makeRowStats(400, [
    { y1: 0, y2: 14, minX: 350, maxX: 410, count: 40 }, // clipped "x+1" at top edge
    { y1: 30, y2: 52, minX: 5, maxX: 520, count: 190 }, // leaked "o hàm số y = f(x)..."
    { y1: 85, y2: 330, minX: 15, maxX: 785, count: 260 }, // main variation table
    { y1: 360, y2: 382, minX: 8, maxX: 360, count: 140 } // leaked "đại của hàm số..."
  ]);
  const case2Clean = computeCleanCropBoundsFromRowStats(case2Rows, 800, 400);
  assert.ok(case2Clean.sy >= 75 && case2Clean.sy <= 85, `Expected top trimmed near 85, got ${case2Clean.sy}`);
  assert.ok(
    case2Clean.sy + case2Clean.sh <= 345 && case2Clean.sy + case2Clean.sh >= 330,
    `Expected bottom trimmed near 330, got ${case2Clean.sy + case2Clean.sh}`
  );

  // Case 3: Short centered caption ("130 cm") below figure must NOT be trimmed
  const case3Rows = makeRowStats(320, [
    { y1: 20, y2: 240, minX: 120, maxX: 680, count: 200 }, // main figure
    { y1: 260, y2: 280, minX: 350, maxX: 450, count: 45 } // centered short caption
  ]);
  const case3Clean = computeCleanCropBoundsFromRowStats(case3Rows, 800, 320);
  assert.ok(case3Clean.sy + case3Clean.sh >= 280, "Centered figure caption should be preserved");

  // ===============================================================
  // Suite 4: DOCX crop source detection, media listing & sourceMediaPath
  // ===============================================================
  assert.equal(isDocxSourceFile({ name: "de_toan_12.docx", type: "" }), true);
  assert.equal(
    isDocxSourceFile({
      name: "exam",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    }),
    true
  );
  assert.equal(isDocxSourceFile({ name: "de_toan_12.doc", type: "application/msword" }), false);
  assert.equal(canCropFromSourceFile({ name: "de_toan_12.docx", type: "" }), true);
  assert.equal(canCropFromSourceFile({ name: "de_toan_12.pdf", type: "application/pdf" }), true);
  assert.equal(canCropFromSourceFile({ name: "de_toan_12.png", type: "image/png" }), true);
  assert.equal(canCropFromSourceFile({ name: "de_toan_12.txt", type: "text/plain" }), false);

  const mockZip = new JSZip();
  mockZip.file("word/media/image10.png", TINY_PNG_BYTES);
  mockZip.file("word/media/image2.jpg", TINY_PNG_BYTES);
  mockZip.file("word/media/image1.svg", "<svg/>");
  mockZip.file("word/media/legacy.wmf", TINY_PNG_BYTES);
  mockZip.file("word/media/old.emf", TINY_PNG_BYTES);
  mockZip.file("word/document.xml", "<w:document/>");
  assert.deepEqual(listDocxImagePathsFromZip(mockZip), [
    "word/media/image1.svg",
    "word/media/image2.jpg",
    "word/media/image10.png"
  ]);

  assert.equal(parsed.questions[0].sourceMediaPath, "word/media/graph1.png");
  assert.equal(parsed.questions[1].sourceMediaPath, "word/media/circuit2.png");
  assert.equal(parsed.questions[2].sourceMediaPath, null);
  assert.equal(parsed.questions[3].sourceMediaPath, null);

  console.log("figureExtractionAndCropping.test.mjs: 4 test suites passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
