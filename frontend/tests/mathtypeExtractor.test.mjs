import assert from "node:assert/strict";
import JSZip from "jszip";
import { convertMtefOleToLatex } from "../src/utils/mtefToLatex.js";
import { convertEqFieldToLatex } from "../src/utils/ommlToLatex.js";
import {
  normalizePdfSymbolText,
  mergePdfSuperscriptsAndSubscripts,
  detectComplexMathTypePdf
} from "../src/utils/pdfMathNormalizer.js";
import { extractFromDocxBuffer } from "../src/utils/examFileExtractor.js";
import { parseExamDocument } from "../src/utils/examImportParser.js";

// ===============================================================
// Helpers to construct real MTEF v5 binary payloads & OLE2 CFBF files
// ===============================================================
function mtefHeaderV5() {
  return [5, 1, 1, 6, 9, ...Array.from("DSMT4").map((c) => c.charCodeAt(0)), 0, 1];
}

function mtefChar(mtcode) {
  return [2, 0x00, 129, mtcode & 0xff, (mtcode >> 8) & 0xff];
}

function mtefText(str) {
  const out = [];
  for (const ch of str) {
    out.push(...mtefChar(ch.charCodeAt(0)));
  }
  return out;
}

function mtefLine(childrenBytes) {
  return [1, 0x00, ...childrenBytes, 0];
}

function mtefNullLine() {
  return [1, 0x01]; // MTEF 5 official xfNULL = 0x01
}

function mtefTmpl(selector, variation, slotsBytes) {
  return [3, 0x00, selector, variation, 0x00, ...slotsBytes, 0];
}

function mtefPile(linesBytes) {
  return [4, 0x00, 1, 1, ...linesBytes, 0];
}

function wrapInEqnOleHeader(mtefBytes) {
  const hdr = new Uint8Array(28 + mtefBytes.length);
  const dv = new DataView(hdr.buffer);
  dv.setUint16(0, 28, true); // cbHdr = 28
  dv.setUint32(12, mtefBytes.length, true); // cbObject
  hdr.set(mtefBytes, 28);
  return hdr;
}

/**
 * Builds a minimal valid OLE2 Compound File Binary (CFBF) containing
 * an "Equation Native" stream stored in regular sector 2.
 */
function buildOle2WithEquationNative(eqNativeBytes) {
  const sectorSize = 512;
  const totalSectors = 4; // header + FAT(0) + Dir(1) + Data(2..n)
  const dataSectors = Math.max(1, Math.ceil(eqNativeBytes.length / sectorSize));
  const buf = new Uint8Array((1 + 2 + dataSectors) * sectorSize);
  const dv = new DataView(buf.buffer);

  // Magic D0 CF 11 E0 A1 B1 1A E1
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x18, 0x003e, true); // minor ver
  dv.setUint16(0x1a, 0x0003, true); // major ver 3
  dv.setUint16(0x1c, 0xfffe, true); // little-endian
  dv.setUint16(0x1e, 9, true); // sectorShift = 9 (512)
  dv.setUint16(0x20, 6, true); // miniSectorShift = 6 (64)
  dv.setUint32(0x2c, 1, true); // numFatSectors
  dv.setUint32(0x30, 1, true); // dirFirstSector = 1
  dv.setUint32(0x38, 0, true); // miniStreamCutoff = 0 (store directly in FAT sector)
  dv.setUint32(0x3c, 0xfffffffe, true); // miniFatFirstSector = ENDOFCHAIN
  dv.setUint32(0x44, 0xfffffffe, true); // difatFirstSector = ENDOFCHAIN
  dv.setUint32(0x4c, 0, true); // DIFAT[0] = FAT sector 0
  for (let i = 1; i < 109; i++) {
    dv.setUint32(0x4c + i * 4, 0xffffffff, true);
  }

  // Sector 0: FAT
  const fatOff = sectorSize;
  dv.setUint32(fatOff + 0 * 4, 0xfffffffd, true); // FATSECT
  dv.setUint32(fatOff + 1 * 4, 0xfffffffe, true); // Dir ENDOFCHAIN
  for (let s = 0; s < dataSectors; s++) {
    const next = s + 1 < dataSectors ? 2 + s + 1 : 0xfffffffe;
    dv.setUint32(fatOff + (2 + s) * 4, next, true);
  }

  // Sector 1: Directory (Entry 0 = Root Entry, Entry 1 = Equation Native)
  const dirOff = 2 * sectorSize;
  const writeDirName = (entryIdx, name) => {
    const base = dirOff + entryIdx * 128;
    for (let i = 0; i < name.length; i++) {
      dv.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    dv.setUint16(base + name.length * 2, 0, true);
    dv.setUint16(base + 64, (name.length + 1) * 2, true);
  };
  writeDirName(0, "Root Entry");
  buf[dirOff + 66] = 5; // Root Storage
  dv.setUint32(dirOff + 116, 0xfffffffe, true);

  writeDirName(1, "Equation Native");
  buf[dirOff + 128 + 66] = 2; // Stream
  dv.setUint32(dirOff + 128 + 116, 2, true); // startSector = 2
  dv.setUint32(dirOff + 128 + 120, eqNativeBytes.length, true); // size

  // Sector 2+: Equation Native payload
  buf.set(eqNativeBytes, 3 * sectorSize);
  void totalSectors;
  return buf;
}

function buildMathOle(bodyBytes) {
  const mtef = Uint8Array.from([...mtefHeaderV5(), ...mtefLine(bodyBytes), 0]);
  return buildOle2WithEquationNative(wrapInEqnOleHeader(mtef));
}

async function runTests() {
  // ===============================================================
  // Suite 1: MTEF v5 Binary -> LaTeX (5 classic THPT math patterns)
  // ===============================================================

  // 1a. Phân số & lũy thừa: (x^2 + 1) / (x - 1) (tmFRACT = 11)
  {
    const ole = buildMathOle(
      mtefTmpl(11, 0, [
        ...mtefLine([
          ...mtefText("x"),
          ...mtefTmpl(28, 0, mtefLine(mtefText("2"))),
          ...mtefText("+1")
        ]),
        ...mtefLine(mtefText("x-1"))
      ])
    );
    const res = convertMtefOleToLatex(ole);
    assert.equal(res.partial, false);
    assert.equal(res.latex, "$\\frac{x^{2}+1}{x-1}$");
  }

  // 1b. Căn bậc hai & căn bậc 3: \sqrt{x+2} và \sqrt[3]{2x-1} (tmROOT = 10)
  {
    const oleSqrt = buildMathOle(
      mtefTmpl(10, 0, [...mtefLine(mtefText("x+2")), ...mtefNullLine()])
    );
    assert.equal(convertMtefOleToLatex(oleSqrt).latex, "$\\sqrt{x+2}$");

    const oleCube = buildMathOle(
      mtefTmpl(10, 1, [...mtefLine(mtefText("2x-1")), ...mtefLine(mtefText("3"))])
    );
    assert.equal(convertMtefOleToLatex(oleCube).latex, "$\\sqrt[3]{2x-1}$");
  }

  // 1c. Hệ phương trình ngoặc nhọn (tmBRACE left-only + PILE)
  {
    const oleCases = buildMathOle(
      mtefTmpl(
        2,
        0x01, // left brace only
        mtefLine(
          mtefPile([
            ...mtefLine(mtefText("x+y=2")),
            ...mtefLine(mtefText("x-y=0"))
          ])
        )
      )
    );
    const res = convertMtefOleToLatex(oleCases);
    assert.equal(res.partial, false);
    assert.equal(res.latex, "$\\begin{cases} x+y=2 \\\\ x-y=0 \\end{cases}$");
  }

  // 1d. Vectơ, ký hiệu Hy Lạp & tập số thực: \overrightarrow{AB}, \alpha \le \pi, x \in \mathbb{R}
  {
    const oleVec = buildMathOle([
      ...mtefTmpl(31, 0, mtefLine(mtefText("AB"))),
      ...mtefText(", "),
      ...mtefChar(0x03b1),
      ...mtefChar(0x2264),
      ...mtefChar(0x03c0),
      ...mtefText(", x"),
      ...mtefChar(0x2208),
      ...mtefChar(0x211d)
    ]);
    const res = convertMtefOleToLatex(oleVec);
    assert.equal(res.partial, false);
    assert.ok(res.latex.includes("\\overrightarrow{AB}"));
    assert.ok(res.latex.includes("\\alpha"));
    assert.ok(res.latex.includes("\\le"));
    assert.ok(res.latex.includes("\\pi"));
    assert.ok(res.latex.includes("\\in"));
    assert.ok(res.latex.includes("\\mathbb{R}"));
  }

  // 1e. Tích phân có cận: \int_{0}^{1} x dx (tmINTEG = 15)
  {
    const oleInt = buildMathOle(
      mtefTmpl(15, 0, [
        ...mtefLine(mtefText("x dx")),
        ...mtefLine(mtefText("0")),
        ...mtefLine(mtefText("1"))
      ])
    );
    const res = convertMtefOleToLatex(oleInt);
    assert.equal(res.partial, false);
    assert.equal(res.latex, "$\\int_{0}^{1} x dx$");
  }

  // 1f. Real MathType 6/7 preamble: EQN_PREFS (18) + FONT_DEF (17) + ENCODING_DEF (19) + FUTURE (100) + LINE
  {
    const eqnPrefs = [
      18, 0x00, // EQN_PREFS, options=0
      1, 0x2f, // sizes: count=1, 1 dimension terminated by 0xF
      1, 0x1f, // spaces: count=1, 1 dimension terminated by 0xF
      2, 1, 0x00, 0 // styles: count=2 (style0: fontIdx=1, charStyle=0; style1: fontIdx=0)
    ];
    const fontDef = [17, 1, ...Array.from("Times New Roman").map((c) => c.charCodeAt(0)), 0];
    const encDef = [19, ...Array.from("MTCode").map((c) => c.charCodeAt(0)), 0];
    const futureRec = [100, 4, 0x01, 0x02, 0x03, 0x04]; // FUTURE record tag=100, len=4
    const mtef = Uint8Array.from([
      ...mtefHeaderV5(),
      ...eqnPrefs,
      ...fontDef,
      ...encDef,
      ...futureRec,
      ...mtefLine(mtefText("x=4")),
      0
    ]);
    const ole = buildOle2WithEquationNative(wrapInEqnOleHeader(mtef));
    const res = convertMtefOleToLatex(ole);
    assert.equal(res.partial, false);
    assert.equal(res.latex, "$x=4$");
  }

  // 1g. Word EQ Field Code
  assert.equal(convertEqFieldToLatex("EQ \\f(x+1,x-1)"), "$\\frac{x+1}{x-1}$");
  assert.equal(convertEqFieldToLatex("EQ \\r(3,2x-1)"), "$\\sqrt[3]{2x-1}$");

  // 1h. MathType PUA space codes (0xEF02, 0xEF04), unmapped PUA sanitization, and glued trig functions (sinx/cosx)
  {
    const oleSpaces = buildMathOle([
      ...mtefText("(c"),
      ...mtefChar(0x2260),
      ...mtefText("0,"),
      ...mtefChar(0xef04), // em space
      ...mtefText("ad-bc"),
      ...mtefChar(0x2260),
      ...mtefText("0)")
    ]);
    const res1 = convertMtefOleToLatex(oleSpaces);
    assert.equal(res1.partial, false);
    assert.ok(!/[\uE000-\uF8FF]/.test(res1.latex), "Should contain no PUA chars");
    assert.ok(res1.latex.includes("\\quad"), "Should map 0xEF04 to \\quad");

    const oleTrig = buildMathOle([
      ...mtefChar(0x222b),
      ...mtefText("f(x)"),
      ...mtefChar(0xef02), // thin space
      ...mtefText("dx=sinx+cosx+C"),
      ...mtefChar(0xe123) // unmapped PUA char
    ]);
    const res2 = convertMtefOleToLatex(oleTrig);
    assert.equal(res2.partial, false);
    assert.ok(!/[\uE000-\uF8FF]/.test(res2.latex), "Should strip unmapped PUA chars");
    assert.ok(res2.latex.includes("\\,dx"), "Should map 0xEF02 to \\,");
    assert.ok(res2.latex.includes("\\sin x"), "Should format sinx as \\sin x");
    assert.ok(res2.latex.includes("\\cos x"), "Should format cosx as \\cos x");
  }

  // 1i. Single-character vector embellishments (embRARROW=11, embR1ARROW=14) & meta/FUTURE records inside embell list
  // Regression for Câu 4: \vec{a} = -2\vec{i} + \vec{j} + 3\vec{k} and Câu 7: \vec{a} = (2;-1;3), \vec{a} - 2\vec{b}
  {
    const mtefEmbellChar = (ch, embellType, prefixMetaBytes = []) => [
      2,
      0x01, // mtefOPT_CHAR_EMBELL
      129,
      ch.charCodeAt(0) & 0xff,
      (ch.charCodeAt(0) >> 8) & 0xff,
      ...prefixMetaBytes,
      6, // EMBELL
      0x00, // opts
      embellType,
      0 // END of embellishment list
    ];

    // Câu 4: \vec{a} = -2\vec{i} + \vec{j} + 3\vec{k} with FULL(10), COLOR(15), FUTURE(100) inside embell lists
    const oleCau4 = buildMathOle([
      ...mtefEmbellChar("a", 11, [10]), // FULL(10) before EMBELL(11=embRARROW)
      ...mtefText("=-2"),
      ...mtefEmbellChar("i", 11, [15, 1]), // COLOR(15, idx=1) before EMBELL
      ...mtefText("+"),
      ...mtefEmbellChar("j", 14, [100, 2, 0x01, 0x02]), // FUTURE(100, len=2) before EMBELL(14=embR1ARROW)
      ...mtefText("+3"),
      ...mtefEmbellChar("k", 11)
    ]);
    const resCau4 = convertMtefOleToLatex(oleCau4);
    assert.equal(resCau4.partial, false);
    assert.equal(resCau4.latex, "$\\vec{a}=-2\\vec{i}+\\vec{j}+3\\vec{k}$");

    // Câu 7: \vec{a} = (2;-1;3) and \vec{a} - 2\vec{b}
    const oleCau7a = buildMathOle([
      ...mtefEmbellChar("a", 11, [10]),
      ...mtefText("="),
      ...mtefTmpl(1, 0, mtefLine(mtefText("2;-1;3")))
    ]);
    const resCau7a = convertMtefOleToLatex(oleCau7a);
    assert.equal(resCau7a.partial, false);
    assert.equal(resCau7a.latex, "$\\vec{a}=\\left(2;-1;3\\right)$");

    const oleCau7b = buildMathOle([
      ...mtefEmbellChar("a", 11, [16, 0x00, 0, 0, 0, 0, 0, 0]), // COLOR_DEF(16, RGB) before EMBELL
      ...mtefText("-2"),
      ...mtefEmbellChar("b", 11)
    ]);
    const resCau7b = convertMtefOleToLatex(oleCau7b);
    assert.equal(resCau7b.partial, false);
    assert.equal(resCau7b.latex, "$\\vec{a}-2\\vec{b}$");

    // Other embellishments (embTILDE=8, embHAT=9, embLARROW=12, embBARROW=13, embOBAR=17, emb3PRIME=37)
    // and templates (tmTILDE=32, tmHAT=33, tmARC=34)
    const oleMisc = buildMathOle([
      ...mtefEmbellChar("x", 8),
      ...mtefEmbellChar("y", 9),
      ...mtefEmbellChar("z", 17),
      ...mtefEmbellChar("f", 37),
      ...mtefTmpl(33, 0, mtefLine(mtefText("NOB"))),
      ...mtefTmpl(34, 0, mtefLine(mtefText("AB")))
    ]);
    const resMisc = convertMtefOleToLatex(oleMisc);
    assert.equal(resMisc.partial, false);
    assert.ok(resMisc.latex.includes("\\tilde{x}"));
    assert.ok(resMisc.latex.includes("\\hat{y}"));
    assert.ok(resMisc.latex.includes("\\overline{z}"));
    assert.ok(resMisc.latex.includes("f'''"));
    assert.ok(resMisc.latex.includes("\\widehat{NOB}"));
    assert.ok(resMisc.latex.includes("\\overset{\\frown}{AB}"));
  }

  // ===============================================================
  // Suite 2: DOCX Integration with MathType OLEObject + WMF Preview
  // ===============================================================
  {
    const oleLogEq = buildMathOle([
      ...mtefText("log"),
      ...mtefTmpl(27, 0, mtefLine(mtefText("3"))),
      ...mtefText("(x-1)=1")
    ]);
    const oleAnsD = buildMathOle(mtefText("x=4"));

    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdMath1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/>
        <Relationship Id="rIdMath2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject2.bin"/>
        <Relationship Id="rIdWmf1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.wmf"/>
      </Relationships>`;

    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document
        xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:o="urn:schemas-microsoft-com:office:office"
        xmlns:v="urn:schemas-microsoft-com:vml"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <w:body>
          <w:p><w:r><w:t>PHẦN I</w:t></w:r></w:p>
          <w:p>
            <w:r><w:t>Câu 1. Nghiệm của phương trình </w:t></w:r>
            <w:r>
              <w:object>
                <v:shape style="width:90pt;height:18pt"><v:imagedata r:id="rIdWmf1"/></v:shape>
                <o:OLEObject Type="Embed" ProgID="Equation.DSMT4" r:id="rIdMath1"/>
              </w:object>
            </w:r>
            <w:r><w:t> là</w:t></w:r>
          </w:p>
          <w:p>
            <w:r><w:t>A. x = 5   B. x = 3   C. x = 2   </w:t></w:r>
            <w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>D. </w:t><w:object><v:shape style="width:30pt;height:14pt"><v:imagedata r:id="rIdWmf1"/></v:shape><o:OLEObject Type="Embed" ProgID="Equation.DSMT4" r:id="rIdMath2"/></w:object></w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const zip = new JSZip();
    zip.file("word/document.xml", docXml);
    zip.file("word/_rels/document.xml.rels", relsXml);
    zip.file("word/embeddings/oleObject1.bin", oleLogEq);
    zip.file("word/embeddings/oleObject2.bin", oleAnsD);
    zip.file("word/media/image1.wmf", Uint8Array.from([1, 2, 3, 4]));

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.questions.length, 1);
    const q1 = parsed.questions[0];
    assert.ok(q1.text.includes("$\\log_{3}(x-1)=1$"), `Unexpected text: ${q1.text}`);
    assert.equal(q1.options.find((o) => o.is_correct)?.code, "D");
    assert.ok(q1.options[3].text.includes("$x=4$"), `Unexpected opt D: ${q1.options[3].text}`);
    // Crucially: WMF preview inside <w:object> MUST NOT trigger an unsupported-image warning!
    assert.equal(q1.imageNote, null);
    assert.equal(q1.needsMathCheck, false);
    assert.ok(parsed.stats.mathCount >= 2);
  }

  // ===============================================================
  // Suite 3: PDF Symbol PUA Normalizer & Superscript Merging
  // ===============================================================
  {
    assert.equal(
      normalizePdfSymbolText("\uF061 \uF0B3 0 \uF0DE x \uF0CE \uF070"),
      "\\alpha   \\ge  0  \\Rightarrow  x  \\in  \\pi "
    );

    const pdfItems = [
      { str: "y = x", x: 50, y: 700, w: 28, fontSize: 12 },
      { str: "3", x: 78.5, y: 704.5, w: 5, fontSize: 8 },
      { str: " - 3x", x: 84, y: 700, w: 26, fontSize: 12 },
      { str: "2", x: 110.5, y: 704.5, w: 5, fontSize: 8 },
      { str: " + 2", x: 116, y: 700, w: 20, fontSize: 12 }
    ];
    const merged = mergePdfSuperscriptsAndSubscripts(pdfItems);
    assert.equal(merged.length, 3);
    assert.equal(merged.map((it) => it.str).join(""), "y = x^3 - 3x^2 + 2");

    assert.equal(detectComplexMathTypePdf(["Câu 1", "x", "2", "1", "\uFFFD", "\uFFFD", "\uFFFD"]), true);
    assert.equal(detectComplexMathTypePdf(["Câu 1. Đạo hàm của hàm số là", "A. 1   B. 2"]), false);
  }

  // ===============================================================
  // Suite 4: Word Data Table (bảng số liệu ghép nhóm) & Office Chart (<c:chart>)
  // ===============================================================
  {
    const tableAndChartXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document
        xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <w:body>
          <w:p><w:r><w:t>PHẦN I</w:t></w:r></w:p>
          <w:p><w:r><w:t>Câu 1. Cho bảng thống kê mẫu số liệu ghép nhóm như sau:</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Nhóm</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>[10; 20)</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>[20; 30)</w:t></w:r></w:p></w:tc>
            </w:tr>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Tần số</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>5</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>8</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
          <w:p><w:r><w:t>A. 10   *B. 13   C. 15   D. 20</w:t></w:r></w:p>
          <w:p>
            <w:r><w:t>Câu 2. Quan sát biểu đồ cột sau:</w:t></w:r>
            <w:r><w:drawing><c:chart r:id="rIdChart1"/></w:drawing></w:r>
          </w:p>
          <w:p><w:r><w:t>*A. Tăng   B. Giảm   C. Không đổi   D. Không xác định</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const zip = new JSZip();
    zip.file("word/document.xml", tableAndChartXml);
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const extracted = await extractFromDocxBuffer(buf);
    const parsed = parseExamDocument(extracted);

    assert.equal(parsed.questions.length, 2);
    assert.ok(parsed.questions[0].text.includes("| Nhóm | [10; 20) | [20; 30) |"));
    assert.ok(parsed.questions[0].text.includes("| --- | --- | --- |"));
    assert.ok(parsed.questions[0].text.includes("| Tần số | 5 | 8 |"));
    assert.equal(parsed.questions[0].options.find((o) => o.is_correct)?.code, "B");
    assert.ok(parsed.questions[1].imageNote && parsed.questions[1].imageNote.includes("biểu đồ"));
  }

  console.log("mathtypeExtractor.test.mjs: 4 test suites passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
