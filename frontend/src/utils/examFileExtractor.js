import JSZip from "jszip";
import * as mammoth from "mammoth";
import { parseExamDocument, STYLE_MARKERS } from "./examImportParser.js";
import { convertOmmlToLatex, convertEqFieldToLatex } from "./ommlToLatex.js";
import { convertMtefOleToLatex } from "./mtefToLatex.js";
import {
  mergePdfSuperscriptsAndSubscripts,
  detectComplexMathTypePdf
} from "./pdfMathNormalizer.js";
import {
  autoCropFiguresFromFile,
  getPdfPageCount,
  renderPdfPagesToJpegs
} from "./examFigureCropper.js";
import {
  parsePageRangeSpec,
  chunkPageNumbers,
  formatPageRangeLabel,
  computeImportStats,
  mergeSplitBatchQuestions,
  mergeAiAnswerKeyIntoQuestions,
  filterPhantomQuestionsAndSalvageAnswers,
  isTimeoutOrOverloadError,
  splitFailedBatch,
  buildPartialStopInfo
} from "./pdfAiChunking.js";
import {
  chunkQuestionsForSolving,
  applyAiSolvedAnswersToQuestions
} from "../../api/_aiSolverLogic.js";

const WEB_IMAGE_MIMES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml"
};

const UNSUPPORTED_WINDOWS_IMAGE_EXTS = new Set(["wmf", "emf"]);

// Ngưỡng lọc bỏ mảnh icon / ký tự công thức nhỏ (< 45x35 px ~ 430000 x 330000 EMU)
const MIN_FIGURE_CX_EMU = 430000;
const MIN_FIGURE_CY_EMU = 330000;

function parseDocxRelsMap(relsXml) {
  const map = new Map();
  if (!relsXml) return map;
  const relRe = /<Relationship\b([^>]+)\/?>/g;
  let m;
  while ((m = relRe.exec(relsXml)) !== null) {
    const attrs = m[1];
    const idMatch = attrs.match(/\bId="([^"]+)"/);
    const targetMatch = attrs.match(/\bTarget="([^"]+)"/);
    if (!idMatch || !targetMatch) continue;
    let target = targetMatch[1].replace(/\\/g, "/").replace(/^\/+/, "");
    if (target.startsWith("../")) {
      target = target.replace(/^\.\.\//, "");
    } else if (!target.startsWith("word/")) {
      target = `word/${target}`;
    }
    map.set(idMatch[1], target);
  }
  return map;
}

function parseVmlDimensionsEmu(shapeXml) {
  const styleMatch = shapeXml.match(/\bstyle="([^"]+)"/i);
  if (!styleMatch) return null;
  const style = styleMatch[1];
  const toEmu = (num, unit) => {
    const val = Number(num);
    if (!Number.isFinite(val)) return null;
    const u = String(unit || "pt").toLowerCase();
    if (u === "px") return Math.round(val * 9525);
    if (u === "in") return Math.round(val * 914400);
    if (u === "cm") return Math.round(val * 360000);
    if (u === "mm") return Math.round(val * 36000);
    return Math.round(val * 12700); // pt
  };
  const wm = style.match(/width\s*:\s*([0-9.]+)\s*(pt|px|in|cm|mm)?/i);
  const hm = style.match(/height\s*:\s*([0-9.]+)\s*(pt|px|in|cm|mm)?/i);
  if (!wm || !hm) return null;
  const cx = toEmu(wm[1], wm[2]);
  const cy = toEmu(hm[1], hm[2]);
  if (cx === null || cy === null) return null;
  return { cx, cy };
}

function extractImageMarkersFromRun(rBody, mediaCtx) {
  if (!mediaCtx) return "";
  const hasChart = rBody.includes("<c:chart") || rBody.includes("<wpg:wgp");
  const hasImg = rBody.includes("a:blip") || rBody.includes("v:imagedata");
  if (!hasImg && !hasChart) return "";

  const tokens = [];
  if (hasChart && !hasImg) {
    tokens.push("⟦IMG_CHART⟧");
    return ` ${tokens.join(" ")} `;
  }
  if (!mediaCtx.relsMap || mediaCtx.relsMap.size === 0) return "";
  const registerRid = (rId, cx, cy) => {
    if (!rId) return;
    // Bỏ qua mảnh công thức/icon nhỏ nếu có kích thước rõ ràng dưới ngưỡng
    if (
      Number.isFinite(cx) &&
      Number.isFinite(cy) &&
      cx > 0 &&
      cy > 0 &&
      cx < MIN_FIGURE_CX_EMU &&
      cy < MIN_FIGURE_CY_EMU
    ) {
      return;
    }
    const targetPath = mediaCtx.relsMap.get(rId);
    if (!targetPath) return;
    const extMatch = targetPath.toLowerCase().match(/\.([a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : "";
    if (WEB_IMAGE_MIMES[ext]) {
      const id = `img_${mediaCtx.mediaRefs.length}`;
      mediaCtx.mediaRefs.push({
        id,
        rId,
        targetPath,
        ext,
        mimeType: WEB_IMAGE_MIMES[ext]
      });
      tokens.push(`⟦IMG:${id}⟧`);
    } else if (UNSUPPORTED_WINDOWS_IMAGE_EXTS.has(ext)) {
      tokens.push(`⟦IMG_UNSUPPORTED:${ext}⟧`);
    }
  };

  // 1. DrawingML (<w:drawing> ... <wp:extent cx="..." cy="..."/> ... <a:blip r:embed="rId..."/>)
  const drawingRe = /<w:drawing\b[^>]*>([\s\S]*?)<\/w:drawing>/g;
  let dm;
  while ((dm = drawingRe.exec(rBody)) !== null) {
    const block = dm[1];
    const extMatch = block.match(/<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/i);
    const cx = extMatch ? Number(extMatch[1]) : NaN;
    const cy = extMatch ? Number(extMatch[2]) : NaN;
    const blipRe = /<a:blip\b[^>]*\br:embed="([^"]+)"/g;
    let bm;
    while ((bm = blipRe.exec(block)) !== null) {
      registerRid(bm[1], cx, cy);
    }
  }

  // 2. VML legacy (<w:pict> ... <v:shape style="..."> <v:imagedata r:id="rId..."/>)
  const pictRe = /<w:pict\b[^>]*>([\s\S]*?)<\/w:pict>/g;
  let pm;
  while ((pm = pictRe.exec(rBody)) !== null) {
    const block = pm[1];
    const dims = parseVmlDimensionsEmu(block);
    const vmlRe = /<v:imagedata\b[^>]*\br:id="([^"]+)"/g;
    let vm;
    while ((vm = vmlRe.exec(block)) !== null) {
      registerRid(vm[1], dims?.cx ?? NaN, dims?.cy ?? NaN);
    }
  }

  return tokens.length > 0 ? ` ${tokens.join(" ")} ` : "";
}

function decodeXmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseHexRgb(hex) {
  if (!hex || typeof hex !== "string") return null;
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16)
  };
}

// Kiểm tra màu nền tô sáng (highlight / shading) khác màu trắng hoặc xám nhạt
function isHighlightFillHex(hex) {
  if (!hex) return false;
  const low = hex.toLowerCase();
  if (low === "auto" || low === "none" || low === "ffffff" || low === "000000") return false;
  const rgb = parseHexRgb(low);
  if (!rgb) return false;
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  // Bỏ qua màu xám nhạt trang trí bảng (r≈g≈b > 220)
  if (max - min < 18 && min > 215) return false;
  return max - min >= 18 || (max < 245 && min > 120);
}

// Kiểm tra màu chữ nổi bật (đỏ, xanh dương, xanh lá, cam...) khác màu đen/xám văn bản thường
function isAccentTextColorHex(hex) {
  if (!hex) return false;
  const low = hex.toLowerCase();
  if (low === "auto" || low === "none" || low === "000000") return false;
  const rgb = parseHexRgb(low);
  if (!rgb) return false;
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  if (max < 95 && max - min < 35) return false; // đen / xám đậm
  if (max - min < 30) return false; // xám trung tính
  return true;
}

function wrapWithStyles(text, { highlight, underline, color, bold }) {
  if (!text) return "";
  let out = text;
  if (bold) out = `${STYLE_MARKERS.B_START}${out}${STYLE_MARKERS.B_END}`;
  if (color) out = `${STYLE_MARKERS.CLR_START}${out}${STYLE_MARKERS.CLR_END}`;
  if (underline) out = `${STYLE_MARKERS.UL_START}${out}${STYLE_MARKERS.UL_END}`;
  if (highlight) out = `${STYLE_MARKERS.HL_START}${out}${STYLE_MARKERS.HL_END}`;
  return out;
}

function extractParagraphRuns(pXml, inheritedHighlight = false, mediaCtx = null) {
  // Loại bỏ <mc:Fallback> khi đã có <mc:Choice> trong <mc:AlternateContent> để tránh trùng lặp hình/công thức
  const cleanPXml = pXml.includes("<mc:AlternateContent")
    ? pXml.replace(
        /<mc:AlternateContent\b[^>]*>([\s\S]*?)<\/mc:AlternateContent>/g,
        (full, inner) => {
          const choice = inner.match(/<mc:Choice\b[^>]*>([\s\S]*?)<\/mc:Choice>/);
          return choice ? choice[1] : full;
        }
      )
    : pXml;

  // Kiểm tra shading cấp đoạn văn <w:pPr><w:shd w:fill="..."/></w:pPr>
  const pPrMatch = cleanPXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/);
  let paraHighlight = inheritedHighlight;
  if (pPrMatch) {
    const shd = pPrMatch[1].match(/<w:shd\b[^>]*w:fill="([^"]+)"/);
    if (shd && isHighlightFillHex(shd[1])) paraHighlight = true;
  }

  let result = "";
  // Quét tuần tự theo đúng thứ tự xuất hiện của <m:oMath>, <w:fldSimple>, <w:hyperlink> và <w:r> trong đoạn văn
  // (bỏ qua <w:r> nằm bên trong <m:oMath> hoặc <w:hyperlink> vì chúng đã được xử lý trong nhánh tương ứng)
  const tokenRe =
    /<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>|<w:fldSimple\b[^>]*w:instr="([^"]+)"[^>]*>[\s\S]*?<\/w:fldSimple>|<w:hyperlink\b[^>]*>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let rm;

  const processSingleRun = (rBody) => {
    const rPrMatch = rBody.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : "";

    const hlAttr = rPr.match(/<w:highlight\b[^>]*w:val="([^"]+)"/);
    const hasRunHl = Boolean(hlAttr && !/^(?:none|white)$/i.test(hlAttr[1]));

    const shdAttr = rPr.match(/<w:shd\b[^>]*w:fill="([^"]+)"/);
    const hasShdHl = Boolean(shdAttr && isHighlightFillHex(shdAttr[1]));

    const uAttr = rPr.match(/<w:u\b[^>]*w:val="([^"]+)"/);
    const hasUl = Boolean(uAttr && !/^none$/i.test(uAttr[1])) || /<w:u\s*\/>/.test(rPr);

    const clrAttr = rPr.match(/<w:color\b[^>]*w:val="([^"]+)"/);
    const hasClr = Boolean(clrAttr && isAccentTextColorHex(clrAttr[1]));

    const bDisable = /<w:b\b[^>]*w:val="(?:0|false|none)"/i.test(rPr);
    const hasBold = !bDisable && /<w:b(?:\s+[^>]*)?\/?>/.test(rPr);

    let runText = "";
    const strippedObjects = [];

    // Quét tuần tự theo đúng thứ tự trái-sang-phải bên trong <w:r>:
    // <w:object> (MathType OLE), <w:instrText> (EQ field), <w:t>, <w:tab/>, <w:br/>
    const innerTokenRe =
      /<w:object\b[^>]*>([\s\S]*?)<\/w:object>|<w:instrText(?:\s+[^>]*)?>([\s\S]*?)<\/w:instrText>|<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
    let tm;
    while ((tm = innerTokenRe.exec(rBody)) !== null) {
      if (tm[1] !== undefined) {
        const oleMatch = tm[1].match(/<o:OLEObject\b([^>]+)\/?>/i);
        if (oleMatch) {
          const attrs = oleMatch[1];
          const rIdMatch = attrs.match(/\br:id="([^"]+)"/i);
          const progIdMatch = attrs.match(/\bProgID="([^"]+)"/i);
          const rId = rIdMatch ? rIdMatch[1] : "";
          const isEqProg = progIdMatch ? /Equation|MathType/i.test(progIdMatch[1]) : false;
          const oleEntry = rId ? mediaCtx?.oleMathMap?.get(rId) : null;
          if (oleEntry || isEqProg) {
            if (oleEntry?.latex) {
              runText += ` ${oleEntry.latex} `;
              if (mediaCtx) mediaCtx.mathCount = (mediaCtx.mathCount || 0) + 1;
            }
            if (!oleEntry || oleEntry.partial) {
              runText += " ⟦MATH_WARN⟧ ";
            }
            strippedObjects.push(tm[0]);
          }
        }
      } else if (tm[2] !== undefined) {
        const eqTex = convertEqFieldToLatex(decodeXmlEntities(tm[2]));
        if (eqTex) {
          runText += ` ${eqTex} `;
          if (mediaCtx) mediaCtx.mathCount = (mediaCtx.mathCount || 0) + 1;
        }
      } else if (tm[3] !== undefined) {
        runText += decodeXmlEntities(tm[3]);
      } else if (tm[0].startsWith("<w:tab")) {
        runText += "   ";
      } else {
        runText += "\n";
      }
    }

    let bodyForImages = rBody;
    for (const objXml of strippedObjects) {
      bodyForImages = bodyForImages.replace(objXml, "");
    }

    const imageMarkers = extractImageMarkersFromRun(bodyForImages, mediaCtx);
    if (!runText && !imageMarkers) return "";
    if (!runText.trim()) return `${runText}${imageMarkers}`;

    const styled = wrapWithStyles(runText, {
      highlight: paraHighlight || hasRunHl || hasShdHl,
      underline: hasUl,
      color: hasClr,
      bold: hasBold
    });
    return imageMarkers ? `${styled}${imageMarkers}` : styled;
  };

  while ((rm = tokenRe.exec(cleanPXml)) !== null) {
    if (rm[0].startsWith("<m:oMath")) {
      const latex = convertOmmlToLatex(rm[0]);
      if (latex) {
        if (mediaCtx) mediaCtx.mathCount = (mediaCtx.mathCount || 0) + 1;
        const hasMathHl =
          paraHighlight ||
          /<w:highlight\b[^>]*w:val="(?!none|white)[^"]+"/i.test(rm[0]) ||
          /<w:shd\b[^>]*w:fill="([^"]+)"/.test(rm[0]);
        result += hasMathHl
          ? wrapWithStyles(latex, { highlight: true, underline: false, color: false, bold: false })
          : latex;
      }
    } else if (rm[1] !== undefined) {
      const eqTex = convertEqFieldToLatex(decodeXmlEntities(rm[1]));
      if (eqTex) {
        if (mediaCtx) mediaCtx.mathCount = (mediaCtx.mathCount || 0) + 1;
        result += ` ${eqTex} `;
      }
    } else if (rm[2] !== undefined) {
      const innerRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
      let im;
      while ((im = innerRe.exec(rm[2])) !== null) {
        result += processSingleRun(im[1]);
      }
    } else if (rm[3] !== undefined) {
      result += processSingleRun(rm[3]);
    }
  }

  return result;
}

function isOptionOrAnswerTable(parsedTable) {
  if (!Array.isArray(parsedTable) || parsedTable.length === 0) return true;
  const flatCells = parsedTable
    .flat()
    .map((c) => String(c || "").replace(/⟦\/?(?:HL|UL|CLR|B)⟧|⟦IMG[^⟧]*⟧|⟦MATH_WARN⟧/g, "").trim())
    .filter(Boolean);
  if (flatCells.length === 0) return true;

  // Bảng 2x2 phương án A/B/C/D hoặc mệnh đề a/b/c/d
  const optionStartCount = flatCells.filter((c) =>
    /^(?:[*✓✔\[\]xX()\s]*)?(?:[A-D][\.\)]|[a-d]\))\s*/.test(c)
  ).length;
  if (optionStartCount >= 2) return true;

  // Bảng đáp án cuối đề (Câu | 1 | 2 | 3..., Đáp án | A | B | C..., hoặc cặp 1.A / 2.B)
  const firstRow = parsedTable[0].map((c) =>
    String(c || "").replace(/⟦\/?(?:HL|UL|CLR|B)⟧/g, "").trim()
  );
  if (firstRow.some((c) => /^(?:C(?:â|a)u|Đáp\s*án|ĐA)$/i.test(c))) return true;
  const answerPairCount = flatCells.filter((c) =>
    /^(?:C(?:â|a)u\s*)?\d{1,3}\s*[\.\):\-–—]\s*[A-D]$/i.test(c)
  ).length;
  if (answerPairCount >= 2) return true;

  // Bảng chứa toàn chữ cái đáp án A/B/C/D hoặc Đ/S
  const allSingleChoice = flatCells.every((c) =>
    /^(?:[A-D]|Đ|S|Đúng|Sai|\d{1,3})$/i.test(c)
  );
  if (allSingleChoice) return true;

  return false;
}

function formatTableAsMarkdownLines(parsedTable) {
  const maxCols = Math.max(...parsedTable.map((r) => r.length), 0);
  if (maxCols < 2) return [];
  const escapeCell = (c) =>
    String(c || "")
      .replace(/⟦\/?(?:HL|UL|CLR|B)⟧/g, "")
      .replace(/\|/g, "\\|")
      .replace(/\s+/g, " ")
      .trim() || " ";
  const mdLines = [];
  parsedTable.forEach((row, rIdx) => {
    const padded = Array.from({ length: maxCols }, (_, ci) => escapeCell(row[ci]));
    mdLines.push(`| ${padded.join(" | ")} |`);
    if (rIdx === 0) {
      mdLines.push(`| ${Array.from({ length: maxCols }, () => "---").join(" | ")} |`);
    }
  });
  return mdLines;
}
export function extractDocxXmlContent(documentXml, { relsMap = null, oleMathMap = null } = {}) {
  const lines = [];
  const tables = [];
  const mediaCtx = {
    relsMap: relsMap instanceof Map ? relsMap : new Map(),
    oleMathMap: oleMathMap instanceof Map ? oleMathMap : new Map(),
    mediaRefs: [],
    mathCount: 0
  };

  const bodyMatch = documentXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : documentXml;

  // Quét tuần tự theo đúng thứ tự xuất hiện của <w:p> và <w:tbl> ở cấp <w:body>
  let pos = 0;
  while (pos < bodyXml.length) {
    const nextP = bodyXml.indexOf("<w:p", pos);
    const nextTbl = bodyXml.indexOf("<w:tbl", pos);

    if (nextP === -1 && nextTbl === -1) break;

    if (nextTbl !== -1 && (nextP === -1 || nextTbl < nextP)) {
      // Tìm điểm đóng </w:tbl> khớp cấp (hỗ trợ bảng lồng nhau)
      let depth = 0;
      let cursor = nextTbl;
      let tblEnd = -1;
      const tblTagRe = /<w:tbl(?:\s|>)|<\/w:tbl>/g;
      tblTagRe.lastIndex = nextTbl;
      let tm;
      while ((tm = tblTagRe.exec(bodyXml)) !== null) {
        if (tm[0].startsWith("<w:tbl")) depth++;
        else {
          depth--;
          if (depth === 0) {
            tblEnd = tm.index + tm[0].length;
            break;
          }
        }
        cursor = tblTagRe.lastIndex;
      }
      if (tblEnd === -1) tblEnd = Math.max(cursor, nextTbl + 6);

      const tblXml = bodyXml.slice(nextTbl, tblEnd);
      const parsedTable = [];
      const rowLinesPending = [];
      let isTwoColQuestionFigureTbl = false;
      const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let trm;
      while ((trm = rowRe.exec(tblXml)) !== null) {
        const rowCells = [];
        const rowCellParas = [];
        const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let tcm;
        while ((tcm = cellRe.exec(trm[1])) !== null) {
          const tcXml = tcm[1];
          const tcPrMatch = tcXml.match(/<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/);
          let cellHighlight = false;
          if (tcPrMatch) {
            const shd = tcPrMatch[1].match(/<w:shd\b[^>]*w:fill="([^"]+)"/);
            if (shd && isHighlightFillHex(shd[1])) cellHighlight = true;
          }
          const cellParas = [];
          const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
          let pm;
          while ((pm = pRe.exec(tcXml)) !== null) {
            const pText = extractParagraphRuns(pm[1], cellHighlight, mediaCtx).trim();
            if (pText) cellParas.push(pText);
          }
          rowCells.push(cellParas.join(" "));
          rowCellParas.push(cellParas);
        }
        if (rowCells.some((c) => c.trim().length > 0)) {
          parsedTable.push(rowCells);

          // Hỗ trợ bố cục bảng 2 cột phổ biến (cột trái là đề bài + A/B/C/D, cột phải là hình minh họa)
          const hasImageMarkerInRow = rowCells.some((c) => /⟦IMG(?:_UNSUPPORTED|_CHART)?:?[^⟧]*⟧/.test(c));
          const hasMultiParaQuestionCell = rowCellParas.some((paras) => paras.length >= 2);
          if (hasImageMarkerInRow && rowCells.length === 2 && hasMultiParaQuestionCell) {
            isTwoColQuestionFigureTbl = true;
            const imgTokens = [];
            const textParas = [];
            for (const paras of rowCellParas) {
              for (const p of paras) {
                const found = p.match(/⟦IMG(?:_UNSUPPORTED|_CHART)?:?[^⟧]*⟧/g);
                if (found) imgTokens.push(...found);
                const withoutImg = p.replace(/⟦IMG(?:_UNSUPPORTED|_CHART)?:?[^⟧]*⟧/g, "").trim();
                if (withoutImg) {
                  for (const sub of withoutImg.split("\n")) {
                    if (sub.trim()) textParas.push(sub.trim());
                  }
                }
              }
            }
            if (textParas.length > 0) {
              rowLinesPending.push(textParas[0]);
              if (imgTokens.length > 0) {
                rowLinesPending.push(imgTokens.join(" "));
              }
              for (let ti = 1; ti < textParas.length; ti++) {
                rowLinesPending.push(textParas[ti]);
              }
            } else if (imgTokens.length > 0) {
              rowLinesPending.push(imgTokens.join(" "));
            }
          } else {
            rowLinesPending.push(rowCells.filter((c) => c.trim().length > 0).join("   "));
          }
        }
      }
      if (parsedTable.length > 0) {
        tables.push(parsedTable);
        const isDataTbl =
          !isTwoColQuestionFigureTbl &&
          parsedTable.length >= 2 &&
          parsedTable.some((r) => r.length >= 2) &&
          !isOptionOrAnswerTable(parsedTable);
        if (isDataTbl) {
          lines.push(...formatTableAsMarkdownLines(parsedTable));
        } else {
          lines.push(...rowLinesPending);
        }
      }
      pos = tblEnd;
    } else {
      // Xử lý <w:p ...>...</w:p>
      const charAfter = bodyXml[nextP + 4];
      if (charAfter !== ">" && charAfter !== " " && charAfter !== "/") {
        // Tránh nhầm <w:pPr>, <w:pgSz>...
        pos = nextP + 4;
        continue;
      }
      if (charAfter === "/") {
        pos = bodyXml.indexOf(">", nextP) + 1;
        continue;
      }
      const pClose = bodyXml.indexOf("</w:p>", nextP);
      if (pClose === -1) break;
      const pXml = bodyXml.slice(nextP, pClose + 6);
      const pText = extractParagraphRuns(pXml, false, mediaCtx);
      if (pText && pText.trim()) {
        for (const sub of pText.split("\n")) {
          if (sub.trim()) lines.push(sub.trim());
        }
      }
      pos = pClose + 6;
    }
  }

  return { lines, tables, mediaRefs: mediaCtx.mediaRefs, mathCount: mediaCtx.mathCount };
}

export async function extractFromDocxBuffer(arrayBuffer) {
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docEntry = zip.file("word/document.xml");
    if (docEntry) {
      const [xml, relsXml] = await Promise.all([
        docEntry.async("string"),
        zip.file("word/_rels/document.xml.rels")?.async("string").catch(() => "") ||
          Promise.resolve("")
      ]);
      const relsMap = parseDocxRelsMap(relsXml);

      // Giải mã trước toàn bộ công thức MathType OLE (word/embeddings/*.bin) được tham chiếu trong document
      const oleMathMap = new Map();
      for (const [rId, targetPath] of relsMap.entries()) {
        if (!/word\/embeddings\/.+\.bin$/i.test(targetPath)) continue;
        const oleEntry = zip.file(targetPath);
        if (!oleEntry) continue;
        try {
          const oleBytes = await oleEntry.async("uint8array");
          const decoded = convertMtefOleToLatex(oleBytes);
          if (decoded.latex || decoded.partial) {
            oleMathMap.set(rId, decoded);
          }
        } catch {
          oleMathMap.set(rId, { latex: "", partial: true });
        }
      }

      const extracted = extractDocxXmlContent(xml, { relsMap, oleMathMap });
      if (extracted.lines.length > 0) {
        const mediaMap = {};
        const canCreateObjectUrl =
          typeof window !== "undefined" &&
          typeof URL !== "undefined" &&
          typeof URL.createObjectURL === "function";

        for (const ref of extracted.mediaRefs || []) {
          const mediaEntry = zip.file(ref.targetPath);
          if (!mediaEntry) continue;
          try {
            const bytes = await mediaEntry.async("uint8array");
            if (!bytes || bytes.length === 0) continue;
            const blob = new Blob([bytes], { type: ref.mimeType });
            mediaMap[ref.id] = {
              blob,
              previewUrl: canCreateObjectUrl ? URL.createObjectURL(blob) : null,
              mimeType: ref.mimeType,
              targetPath: ref.targetPath
            };
          } catch {
            // Bỏ qua tệp media hỏng trong archive
          }
        }
        return {
          lines: extracted.lines,
          tables: extracted.tables,
          mediaMap,
          mathCount: extracted.mathCount || 0
        };
      }
    }
  } catch {
    // Fallback sang mammoth nếu cấu trúc zip đặc biệt
  }

  const fallback = await mammoth.extractRawText({ arrayBuffer });
  const rawLines = String(fallback?.value || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return { lines: rawLines, tables: [], mediaMap: {}, mathCount: 0 };
}

function multiplyMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
}

function isHighlightRgbFloat(r, g, b) {
  // Chuẩn hóa về [0..1] nếu PDF trả [0..255]
  const nr = r > 1 ? r / 255 : r;
  const ng = g > 1 ? g / 255 : g;
  const nb = b > 1 ? b / 255 : b;
  const max = Math.max(nr, ng, nb);
  const min = Math.min(nr, ng, nb);
  if (max > 0.96 && min > 0.92) return false; // trắng
  if (max < 0.25) return false; // đen
  if (max - min < 0.1 && min > 0.82) return false; // xám nhạt
  return max - min >= 0.12 && max >= 0.45;
}

function rectsOverlap(itemBox, rectBox) {
  const ix1 = itemBox.x;
  const iy1 = itemBox.y;
  const ix2 = itemBox.x + Math.max(itemBox.w, 4);
  const iy2 = itemBox.y + Math.max(itemBox.h, 6);

  const rx1 = Math.min(rectBox[0], rectBox[2]);
  const ry1 = Math.min(rectBox[1], rectBox[3]);
  const rx2 = Math.max(rectBox[0], rectBox[2]);
  const ry2 = Math.max(rectBox[1], rectBox[3]);

  const overlapX = Math.max(0, Math.min(ix2, rx2) - Math.max(ix1, rx1));
  const overlapY = Math.max(0, Math.min(iy2, ry2) - Math.max(iy1, ry1));
  if (overlapX <= 0 || overlapY <= 0) return false;

  const itemW = Math.max(ix2 - ix1, 1);
  const itemH = Math.max(iy2 - iy1, 1);
  return overlapX / itemW >= 0.35 && overlapY / itemH >= 0.3;
}

let pdfjsPromise = null;
async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.js").then((mod) => {
      const pdfjsLib = mod.default || mod;
      if (typeof window !== "undefined" && pdfjsLib.GlobalWorkerOptions) {
        try {
          pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
            "pdfjs-dist/legacy/build/pdf.worker.min.js",
            import.meta.url
          ).toString();
        } catch {
          // ignore worker URL resolution in non-Vite test runners
        }
      }
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

function isAccentRgbFloat(r, g, b) {
  const nr = r > 1 ? r / 255 : r;
  const ng = g > 1 ? g / 255 : g;
  const nb = b > 1 ? b / 255 : b;
  const max = Math.max(nr, ng, nb);
  const min = Math.min(nr, ng, nb);
  if (max < 0.32 && max - min < 0.15) return false; // đen / xám đậm
  if (max > 0.94 && min > 0.9) return false; // trắng
  return max - min >= 0.22;
}

async function extractPdfStyleRegions(page, OPS) {
  const highlightRects = [];
  const underlineRects = [];
  const colorPoints = [];

  try {
    const opList = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0];
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    let fillRgb = [0, 0, 0];
    let strokeRgb = [0, 0, 0];
    let pendingRects = [];

    const isArrayLike = (v) => Boolean(v && typeof v.length === "number");

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push({ ctm: [...ctm], fillRgb: [...fillRgb], strokeRgb: [...strokeRgb] });
      } else if (fn === OPS.restore) {
        const prev = stack.pop();
        if (prev) {
          ctm = prev.ctm;
          fillRgb = prev.fillRgb;
          strokeRgb = prev.strokeRgb;
        }
      } else if (fn === OPS.transform && isArrayLike(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, args);
      } else if (fn === OPS.setFillRGBColor && isArrayLike(args) && args.length >= 3) {
        fillRgb = [Number(args[0]) || 0, Number(args[1]) || 0, Number(args[2]) || 0];
      } else if (fn === OPS.setStrokeRGBColor && isArrayLike(args) && args.length >= 3) {
        strokeRgb = [Number(args[0]) || 0, Number(args[1]) || 0, Number(args[2]) || 0];
      } else if (fn === OPS.setFillCMYKColor && isArrayLike(args) && args.length >= 4) {
        const [c, m, y, k] = [args[0], args[1], args[2], args[3]].map((v) => Number(v) || 0);
        fillRgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
      } else if (fn === OPS.setFillGray && isArrayLike(args) && args.length >= 1) {
        const g = Number(args[0]) || 0;
        fillRgb = [g, g, g];
      } else if (fn === OPS.beginText) {
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.setTextMatrix && isArrayLike(args) && args.length >= 6) {
        tm = [args[0], args[1], args[2], args[3], args[4], args[5]];
        tlm = [...tm];
      } else if (fn === OPS.moveText && isArrayLike(args) && args.length >= 2) {
        tlm = multiplyMatrix(tlm, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]);
        tm = [...tlm];
      } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
        if (isAccentRgbFloat(fillRgb[0], fillRgb[1], fillRgb[2])) {
          const worldTm = multiplyMatrix(ctm, tm);
          colorPoints.push({ x: worldTm[4], y: worldTm[5] });
        }
      } else if (fn === OPS.constructPath && isArrayLike(args) && args.length >= 2) {
        const subOps = args[0] || [];
        const coords = args[1] || [];
        const bbox = args[2];
        let ci = 0;
        pendingRects = [];
        for (let si = 0; si < subOps.length; si++) {
          const sop = subOps[si];
          if (sop === OPS.rectangle && ci + 3 < coords.length) {
            const rx = coords[ci];
            const ry = coords[ci + 1];
            const rw = coords[ci + 2];
            const rh = coords[ci + 3];
            ci += 4;
            const x1 = ctm[0] * rx + ctm[2] * ry + ctm[4];
            const y1 = ctm[1] * rx + ctm[3] * ry + ctm[5];
            const x2 = ctm[0] * (rx + rw) + ctm[2] * (ry + rh) + ctm[4];
            const y2 = ctm[1] * (rx + rw) + ctm[3] * (ry + rh) + ctm[5];
            pendingRects.push([x1, y1, x2, y2]);
          } else if (sop === OPS.moveTo || sop === OPS.lineTo) {
            ci += 2;
          } else if (sop === OPS.curveTo) {
            ci += 6;
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            ci += 4;
          }
        }
        // Hỗ trợ đường kẻ hoặc polygon 4 đỉnh (Word xuất PDF thường dùng moveTo + lineTo thay vì rectangle)
        if (pendingRects.length === 0 && isArrayLike(bbox) && bbox.length >= 4) {
          const [minX, maxX, minY, maxY] = bbox;
          const x1 = ctm[0] * minX + ctm[2] * minY + ctm[4];
          const y1 = ctm[1] * minX + ctm[3] * minY + ctm[5];
          const x2 = ctm[0] * maxX + ctm[2] * maxY + ctm[4];
          const y2 = ctm[1] * maxX + ctm[3] * maxY + ctm[5];
          pendingRects.push([x1, y1, x2, y2]);
        }
      } else if (
        (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke) &&
        pendingRects.length > 0
      ) {
        const isHlColor = isHighlightRgbFloat(fillRgb[0], fillRgb[1], fillRgb[2]);
        for (const r of pendingRects) {
          const w = Math.abs(r[2] - r[0]);
          const h = Math.abs(r[3] - r[1]);
          if (isHlColor && h >= 4 && h <= 36 && w >= 4 && w <= 520) {
            highlightRects.push(r);
          } else if (h <= 2.6 && w >= 5 && w <= 260) {
            // Đường gạch chân mảnh vẽ bằng hình chữ nhật hẹp ngay dưới chân chữ (Word -> PDF)
            const minX = Math.min(r[0], r[2]);
            const maxX = Math.max(r[0], r[2]);
            const baseY = Math.max(r[1], r[3]);
            underlineRects.push([minX, baseY - 1, maxX, baseY + 11]);
          }
        }
        pendingRects = [];
      } else if (fn === OPS.stroke && pendingRects.length > 0) {
        for (const r of pendingRects) {
          const w = Math.abs(r[2] - r[0]);
          const h = Math.abs(r[3] - r[1]);
          if (h <= 2.2 && w >= 5 && w <= 260) {
            const minX = Math.min(r[0], r[2]);
            const maxX = Math.max(r[0], r[2]);
            const baseY = Math.max(r[1], r[3]);
            underlineRects.push([minX, baseY - 1, maxX, baseY + 11]);
          }
        }
        pendingRects = [];
      } else if (fn === OPS.endPath) {
        pendingRects = [];
      }
    }
  } catch {
    // Một số PDF mã hóa vector đặc biệt có thể bỏ qua bước quét path
  }
  return { highlightRects, underlineRects, colorPoints };
}

export async function extractFromPdfBuffer(arrayBuffer) {
  const pdfjsLib = await loadPdfJs();
  const data = new Uint8Array(arrayBuffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: true,
    disableWorker: typeof window === "undefined"
  });
  const pdf = await loadingTask.promise;
  const lines = [];
  let scannedPages = 0;
  let textPages = 0;
  let totalPuaSymbols = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const [textContent, annotations, styleRegions] = await Promise.all([
      page.getTextContent(),
      page.getAnnotations().catch(() => []),
      pdfjsLib.OPS
        ? extractPdfStyleRegions(page, pdfjsLib.OPS)
        : Promise.resolve({ highlightRects: [], underlineRects: [], colorPoints: [] })
    ]);

    const highlightRects = [...styleRegions.highlightRects];
    const underlineRects = [...styleRegions.underlineRects];
    const colorPoints = styleRegions.colorPoints || [];

    for (const ann of annotations || []) {
      if (!Array.isArray(ann?.rect) || ann.rect.length < 4) continue;
      const subtype = String(ann.subtype || "");
      if (/Highlight/i.test(subtype)) {
        highlightRects.push(ann.rect);
      } else if (/Underline/i.test(subtype)) {
        underlineRects.push(ann.rect);
      }
    }

    const styles = textContent.styles || {};
    const items = [];

    for (const item of textContent.items || []) {
      if (!item || typeof item.str !== "string") continue;
      // Bỏ qua các item khoảng trắng giả do PDF.js chèn nối giữa 2 cột để bảo toàn khoảng cách cột thực tế
      if (!item.str.trim()) continue;

      const tr = item.transform || [1, 0, 0, 1, 0, 0];
      const x = tr[4];
      const y = tr[5];
      const fontSize = Math.max(Math.hypot(tr[2], tr[3]), Math.abs(tr[0]), 8);
      const w = item.width > 0 ? item.width : item.str.length * fontSize * 0.48;
      const h = item.height > 0 ? item.height : fontSize;

      const box = { x, y, w, h };
      const isHl = highlightRects.some((r) => rectsOverlap(box, r));
      const isUl = underlineRects.some((r) => rectsOverlap(box, r));
      const isClr = colorPoints.some(
        (pt) => Math.abs(pt.y - y) <= 3.5 && pt.x >= x - 4 && pt.x <= x + w + 4
      );
      const fontMeta = `${item.fontName || ""} ${styles[item.fontName]?.fontFamily || ""}`;
      const isBold = /(?:bold|black|heavy|demi)/i.test(fontMeta);

      items.push({
        str: item.str,
        x,
        y,
        w,
        fontSize,
        hasEOL: Boolean(item.hasEOL),
        isHl,
        isUl,
        isClr,
        isBold
      });
    }

    if (items.length === 0) {
      scannedPages++;
      continue;
    }
    textPages++;

    for (const it of items) {
      const puaHits = String(it.str || "").match(/[\uF020-\uF0FF]/g);
      if (puaHits) totalPuaSymbols += puaHits.length;
    }

    // Chuẩn hóa ký tự Symbol/MT Extra (PUA) và ghép số mũ/chỉ số dưới theo tọa độ trước khi gom dòng
    const mergedItems = mergePdfSuperscriptsAndSubscripts(items);

    // Gom các text item nằm trên cùng một dòng theo tọa độ Y (sai số ~3.8pt cho chỉ số trên/dưới nhỏ)
    mergedItems.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3.8) return b.y - a.y;
      return a.x - b.x;
    });

    const rowClusters = [];
    for (const it of mergedItems) {
      const lastCluster = rowClusters[rowClusters.length - 1];
      if (!lastCluster || Math.abs(lastCluster.y - it.y) > 3.8) {
        rowClusters.push({ y: it.y, items: [it] });
      } else {
        lastCluster.items.push(it);
      }
    }

    for (const cluster of rowClusters) {
      cluster.items.sort((a, b) => a.x - b.x);
      let lineBuf = "";
      let prevEnd = null;
      let prevFont = 10;

      for (const it of cluster.items) {
        if (!it.str) continue;
        if (prevEnd !== null) {
          const gap = it.x - prevEnd;
          if (gap > Math.max(prevFont * 1.75, 16)) {
            lineBuf += "   ";
          } else if (gap > Math.max(prevFont * 0.14, 1.1)) {
            if (!lineBuf.endsWith(" ") && !it.str.startsWith(" ")) {
              lineBuf += " ";
            }
          }
        }

        const formatted = it.str.trim()
          ? wrapWithStyles(it.str, {
              highlight: it.isHl,
              underline: it.isUl,
              color: it.isClr,
              bold: it.isBold
            })
          : it.str;

        lineBuf += formatted;
        prevEnd = it.x + it.w;
        prevFont = it.fontSize || 10;
      }

      if (lineBuf.trim()) {
        lines.push(lineBuf.trim());
      }
    }
  }

  const hasComplexMathType = detectComplexMathTypePdf(lines, { puaCount: totalPuaSymbols });

  return {
    lines,
    tables: [],
    pdfMeta: {
      totalPages: pdf.numPages,
      textPages,
      scannedPages,
      hasComplexMathType
    }
  };
}

export async function parseExamFile(file) {
  if (!file) {
    throw new Error("Chọn tệp Word (.docx) hoặc PDF (.pdf) trước khi tiếp tục.");
  }
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();

  if (name.endsWith(".doc") && !name.endsWith(".docx")) {
    throw new Error(
      "Chưa hỗ trợ định dạng Word 97-2003 (.doc). Mở tệp trong Word và lưu lại dưới dạng .docx hoặc .pdf rồi tải lên."
    );
  }

  const isPdf = name.endsWith(".pdf") || type === "application/pdf";
  const isDocx =
    name.endsWith(".docx") ||
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  if (!isPdf && !isDocx) {
    throw new Error(
      "Định dạng tệp chưa hỗ trợ. Chọn tệp Word (.docx), PDF (.pdf), hoặc dùng 'Đọc PDF scan / Ảnh bằng AI' cho ảnh chụp đề (.png, .jpg, .webp)."
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const extracted = isPdf
    ? await extractFromPdfBuffer(arrayBuffer)
    : await extractFromDocxBuffer(arrayBuffer);

  if (
    isPdf &&
    extracted.pdfMeta &&
    extracted.pdfMeta.totalPages > 0 &&
    extracted.pdfMeta.textPages === 0
  ) {
    const scanErr = new Error(
      "Tệp PDF này là bản scan hoặc ảnh chụp nên không có lớp văn bản trực tiếp. Chọn 'Đọc PDF scan / Ảnh bằng AI' để trích xuất câu hỏi tự động."
    );
    scanErr.code = "PDF_SCANNED_IMAGE";
    throw scanErr;
  }

  const result = parseExamDocument(extracted);
  return {
    ...result,
    pdfMeta: extracted.pdfMeta || null,
    fileType: isPdf ? "pdf" : "docx",
    fileName: file.name
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function createAbortError(message = "Đã hủy quá trình đọc đề bằng AI.") {
  const err = new Error(message);
  err.name = "AbortError";
  err.code = "IMPORT_ABORTED";
  return err;
}

async function callParsePdfAiEndpoint(idToken, payload, { signal } = {}) {
  let resp;
  try {
    resp = await fetch("/api/parse-pdf-ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(payload),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) {
      throw createAbortError();
    }
    throw new Error("Không thể kết nối trình đọc đề AI. Kiểm tra mạng và thử lại.");
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401) {
      const err = new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
      err.status = 401;
      throw err;
    }
    if (resp.status === 403) {
      const err = new Error(
        "Tài khoản hiện tại không có quyền dùng trình đọc đề AI. Đăng nhập bằng tài khoản Giáo viên hoặc Quản trị viên."
      );
      err.status = 403;
      throw err;
    }
    if (resp.status === 504) {
      const err = new Error(
        data?.error ||
          "Cụm trang vượt giới hạn 60 giây của máy chủ do quá nhiều công thức."
      );
      err.status = 504;
      err.code = data?.code || "AI_TIMEOUT";
      throw err;
    }
    const err = new Error(
      data?.error || "Không thể đọc tệp bằng AI lúc này. Kiểm tra kết nối và thử lại."
    );
    err.status = resp.status;
    err.code = data?.code || "AI_ERROR";
    throw err;
  }
  return data;
}

export async function parseExamFileWithAI(file, options = {}) {
  if (!file) {
    throw new Error("Chọn tệp PDF (.pdf) hoặc ảnh chụp đề (.png, .jpg, .webp) trước khi tiếp tục.");
  }
  const { pageRange = "", batchSize = 2, onProgress = null, signal = null } = options || {};
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  const isPdf = name.endsWith(".pdf") || type === "application/pdf";
  const isImg =
    type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name);

  if (!isPdf && !isImg) {
    throw new Error(
      "Định dạng tệp chưa hỗ trợ trong chế độ AI. Chọn tệp PDF (.pdf) hoặc ảnh chụp đề (.png, .jpg, .webp); nếu là tệp Word có công thức MathType, lưu sang PDF rồi tải lên."
    );
  }

  const { auth } = await import("../firebase.js");
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let idToken = "";
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  // Luồng ảnh chụp đơn lẻ (.png, .jpg, .webp)
  if (isImg) {
    if (file.size > 3.8 * 1024 * 1024) {
      throw new Error(
        "Ảnh vượt giới hạn 3,8 MB của chế độ AI. Nén nhỏ ảnh trước khi tải lên."
      );
    }
    onProgress?.({
      stage: "analyzing",
      currentBatch: 1,
      totalBatches: 1,
      percent: 30,
      message: "AI đang phân tích ảnh đề thi…"
    });
    const ab = await file.arrayBuffer();
    const fileBase64 = arrayBufferToBase64(ab);
    const data = await callParsePdfAiEndpoint(
      idToken,
      {
        fileName: file.name,
        mimeType: type || "image/png",
        fileBase64
      },
      { signal }
    );
    if (Array.isArray(data?.questions) && data.questions.length > 0) {
      if (Array.isArray(data?.answerKey) && data.answerKey.length > 0) {
        data.questions = mergeAiAnswerKeyIntoQuestions(data.questions, data.answerKey);
      }
      onProgress?.({
        stage: "cropping",
        currentBatch: 1,
        totalBatches: 1,
        percent: 85,
        message: "Đang tự động cắt hình minh họa…"
      });
      try {
        data.questions = await autoCropFiguresFromFile(file, data.questions);
      } catch {
        // Giữ nguyên kết quả câu hỏi và image_note nếu cắt ảnh lỗi cục bộ
      }
      data.stats = computeImportStats(data.questions);
    }
    return data;
  }

  // Luồng PDF: render từng cụm trang sang JPEG sắc nét và gửi theo lô (không bị giới hạn 3,8 MB)
  const totalPages = await getPdfPageCount(file);
  if (totalPages === 0) {
    throw new Error("Không đọc được trang nào từ tệp PDF này. Kiểm tra lại tệp và thử lại.");
  }

  const targetPages = parsePageRangeSpec(pageRange, totalPages);
  const queue = [...chunkPageNumbers(targetPages, batchSize)];
  const totalPagesToProcess = Math.max(1, targetPages.length);
  let pagesDone = 0;
  let completedSteps = 0;
  const completedPages = [];
  const allQuestions = [];
  const allAnswerKeys = [];
  let previousContext = null;
  let poweredBy = "gemini-4-hydrogen";
  let partialStopRaw = null;

  while (queue.length > 0) {
    if (signal?.aborted) {
      if (allQuestions.length > 0) {
        partialStopRaw = {
          completedPages,
          failedBatchPages: [],
          remainingQueue: queue,
          totalTargetPages: totalPagesToProcess,
          reason: "Bạn đã chủ động dừng quét giữa chừng",
          status: 0,
          aborted: true
        };
        break;
      }
      throw createAbortError();
    }

    const batchPages = queue.shift();
    const batchLabel = formatPageRangeLabel(batchPages);
    const totalEstimatedSteps = completedSteps + queue.length + 1;
    const basePercent = Math.round((pagesDone / totalPagesToProcess) * 85);

    onProgress?.({
      stage: "rendering",
      currentBatch: completedSteps + 1,
      totalBatches: totalEstimatedSteps,
      pages: batchPages,
      extractedSoFar: allQuestions.length,
      percent: Math.max(5, basePercent),
      message: `Đang chuẩn bị ảnh ${batchLabel} (lượt ${completedSteps + 1}/${totalEstimatedSteps})…`
    });

    const pageImages = await renderPdfPagesToJpegs(file, batchPages, {
      scale: 1.75,
      quality: 0.88
    });

    if (signal?.aborted) {
      if (allQuestions.length > 0) {
        partialStopRaw = {
          completedPages,
          failedBatchPages: batchPages,
          remainingQueue: queue,
          totalTargetPages: totalPagesToProcess,
          reason: "Bạn đã chủ động dừng quét giữa chừng",
          status: 0,
          aborted: true
        };
        break;
      }
      throw createAbortError();
    }

    onProgress?.({
      stage: "analyzing",
      currentBatch: completedSteps + 1,
      totalBatches: totalEstimatedSteps,
      pages: batchPages,
      extractedSoFar: allQuestions.length,
      percent: Math.min(85, Math.round(((pagesDone + batchPages.length * 0.45) / totalPagesToProcess) * 85)),
      message: `AI đang đọc ${batchLabel} (lượt ${completedSteps + 1}/${totalEstimatedSteps}${
        allQuestions.length > 0 ? ` · đã trích ${allQuestions.length} câu` : ""
      }${allAnswerKeys.length > 0 ? ` · ${allAnswerKeys.length} đáp án` : ""})…`
    });

    let batchData;
    try {
      batchData = await callParsePdfAiEndpoint(
        idToken,
        {
          fileName: file.name,
          pageImages,
          previousContext
        },
        { signal }
      );
    } catch (batchErr) {
      if (batchErr?.name === "AbortError" || signal?.aborted) {
        if (allQuestions.length > 0) {
          partialStopRaw = {
            completedPages,
            failedBatchPages: batchPages,
            remainingQueue: queue,
            totalTargetPages: totalPagesToProcess,
            reason: "Bạn đã chủ động dừng quét giữa chừng",
            status: 0,
            aborted: true
          };
          break;
        }
        throw createAbortError();
      }

      const splitBatches = isTimeoutOrOverloadError(batchErr)
        ? splitFailedBatch(batchPages)
        : null;
      if (splitBatches) {
        queue.unshift(...splitBatches);
        onProgress?.({
          stage: "analyzing",
          currentBatch: completedSteps + 1,
          totalBatches: completedSteps + queue.length,
          pages: batchPages,
          extractedSoFar: allQuestions.length,
          percent: Math.max(5, basePercent),
          message: `Cụm ${batchLabel} nhiều công thức vượt 60 giây, đang tự động tách đọc từng trang…`
        });
        continue;
      }

      // Giữ lại toàn bộ câu hỏi đã trích xuất thành công trước khi gặp lỗi (VD: 429 Free Tier, 503/504, mất mạng)
      if (allQuestions.length > 0 && Number(batchErr?.status) !== 401 && Number(batchErr?.status) !== 403) {
        partialStopRaw = {
          completedPages,
          failedBatchPages: batchPages,
          remainingQueue: queue,
          totalTargetPages: totalPagesToProcess,
          reason: batchErr?.message || "Quá trình đọc AI bị gián đoạn",
          status: Number(batchErr?.status) || 0,
          aborted: false
        };
        break;
      }

      if (isTimeoutOrOverloadError(batchErr)) {
        const savedHint =
          allQuestions.length > 0
            ? ` (đã đọc trước đó ${allQuestions.length} câu ở các trang trước)`
            : "";
        throw new Error(
          `${batchLabel.charAt(0).toUpperCase() + batchLabel.slice(1)} có quá nhiều công thức nên vượt giới hạn 60 giây của máy chủ${savedHint}. Thử chọn phạm vi nhỏ hơn (4–6 trang mỗi lần) rồi thử lại.`
        );
      }
      throw batchErr;
    }

    completedSteps += 1;
    pagesDone += batchPages.length;
    completedPages.push(...batchPages);
    if (batchData?.poweredBy) poweredBy = batchData.poweredBy;
    if (Array.isArray(batchData?.questions) && batchData.questions.length > 0) {
      allQuestions.push(...batchData.questions);
    }
    if (Array.isArray(batchData?.answerKey) && batchData.answerKey.length > 0) {
      allAnswerKeys.push(...batchData.answerKey);
    }
    if (batchData?.lastContext) {
      previousContext = batchData.lastContext;
    }
    // Nếu câu hỏi cuối cùng của lô hiện tại đang bị khuyết phương án (VD: đề + hình ở cuối trang, a/b/c/d ở trang sau),
    // chủ động đánh dấu ngữ cảnh nối tiếp để lô kế tiếp trích xuất và ghép lại chính xác.
    if (Array.isArray(batchData?.questions) && batchData.questions.length > 0) {
      const lastQ = batchData.questions[batchData.questions.length - 1];
      const isOptionBased =
        lastQ?.question_type === "true_false" || lastQ?.question_type === "multiple_choice";
      const optCount = Array.isArray(lastQ?.options) ? lastQ.options.length : 0;
      if (isOptionBased && optCount < 4) {
        previousContext = {
          mode: "questions",
          question_type: lastQ.question_type,
          question_number: lastQ.question_number ?? previousContext?.question_number ?? null,
          incomplete_options: true,
          existing_option_count: optCount
        };
      }
    }
  }

  // Ghép các câu hỏi bị tách ngang giữa 2 lô trang (đề+hình ở cuối trang trước, các ý a/b/c/d ở đầu trang sau)
  const stitchedQuestions = mergeSplitBatchQuestions(allQuestions);
  // Lọc bỏ "câu hỏi ma" sinh nhầm từ tiêu đề bảng đáp án (cứu đáp án sang answerKey) rồi ghép đáp án xuyên trang
  const cleaned = filterPhantomQuestionsAndSalvageAnswers(stitchedQuestions, allAnswerKeys);
  let finalQuestions =
    cleaned.answerKeys.length > 0
      ? mergeAiAnswerKeyIntoQuestions(cleaned.questions, cleaned.answerKeys)
      : cleaned.questions;
  if (finalQuestions.length > 0) {
    onProgress?.({
      stage: "cropping",
      currentBatch: completedSteps,
      totalBatches: completedSteps,
      extractedSoFar: finalQuestions.length,
      percent: 92,
      message: `Đang tự động cắt hình vẽ & bảng biến thiên cho ${finalQuestions.length} câu hỏi…`
    });
    try {
      finalQuestions = await autoCropFiguresFromFile(file, finalQuestions);
    } catch {
      // Nếu cắt tự động gặp lỗi cục bộ vẫn giữ nguyên kết quả câu hỏi và image_note
    }
  }

  const partialInfo = partialStopRaw
    ? buildPartialStopInfo({
        ...partialStopRaw,
        extractedCount: finalQuestions.length
      })
    : null;

  onProgress?.({
    stage: "done",
    currentBatch: completedSteps,
    totalBatches: completedSteps,
    extractedSoFar: finalQuestions.length,
    percent: 100,
    message: partialInfo
      ? `Đã dừng giữa chừng và giữ lại ${finalQuestions.length} câu hỏi.`
      : `Hoàn tất trích xuất ${finalQuestions.length} câu hỏi.`
  });

  return {
    questions: finalQuestions,
    stats: computeImportStats(finalQuestions),
    fileName: file.name,
    fileType: "pdf",
    totalPages,
    processedPages: partialInfo ? completedPages : targetPages,
    partial: partialInfo,
    poweredBy
  };
}

async function callSolveQuestionsAiEndpoint(idToken, payload) {
  let resp;
  try {
    resp = await fetch("/api/solve-questions-ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error("Không thể kết nối trình giải đề AI. Kiểm tra mạng và thử lại.");
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401) {
      const err = new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
      err.status = 401;
      throw err;
    }
    if (resp.status === 403) {
      const err = new Error(
        "Tài khoản hiện tại không có quyền dùng trình giải đề AI. Đăng nhập bằng tài khoản Giáo viên hoặc Quản trị viên."
      );
      err.status = 403;
      throw err;
    }
    if (resp.status === 504) {
      const err = new Error(
        data?.error || "Lượt giải vượt giới hạn 60 giây của máy chủ."
      );
      err.status = 504;
      err.code = data?.code || "AI_TIMEOUT";
      throw err;
    }
    const err = new Error(
      data?.error || "Không thể giải đáp án bằng AI lúc này. Kiểm tra kết nối và thử lại."
    );
    err.status = resp.status;
    err.code = data?.code || "AI_ERROR";
    throw err;
  }
  return data;
}

/**
 * Gửi các câu hỏi chưa có đáp án lên /api/solve-questions-ai theo từng lô nhỏ (mặc định 5 câu/lượt),
 * kèm ảnh minh họa/đồ thị đã cắt (nếu có) để AI tự giải đáp án và lời giải chuẩn KaTeX.
 * Tự động tách nhỏ lô khi gặp 504/timeout và không bao giờ ghi đè đáp án đã có sẵn.
 */
export async function solveQuestionsWithAI(questions = [], options = {}) {
  const list = Array.isArray(questions) ? questions : [];
  const {
    indices = null,
    subject = "",
    gradeLevel = "12",
    batchSize = 5,
    onProgress = null
  } = options || {};

  const targetIndices = Array.isArray(indices)
    ? indices.filter((i) => Number.isInteger(i) && i >= 0 && i < list.length)
    : list
        .map((q, idx) => {
          const isInvalidSa =
            q?.question_type === "short_answer" &&
            (!q.short_answer || !/^-?[0-9]+([.,][0-9]+)?$/.test(String(q.short_answer).trim()));
          return !q?.answerDetected || isInvalidSa ? idx : -1;
        })
        .filter((i) => i >= 0);

  if (targetIndices.length === 0) {
    return { questions: list.slice(), solvedCount: 0, skippedCount: 0, poweredBy: null };
  }

  const { auth } = await import("../firebase.js");
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  let idToken = "";
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.");
  }

  const allowedImgMimes = new Set(["image/png", "image/jpeg", "image/webp"]);
  const preparedItems = [];
  for (const idx of targetIndices) {
    const q = list[idx];
    const item = {
      index: idx,
      question_type: q.question_type || "multiple_choice",
      passage: q.passage || null,
      text: q.text || "",
      options: Array.isArray(q.options)
        ? q.options.map((o) => ({ code: o.code, text: o.text || "" }))
        : [],
      image_note: q.image_note || q.imageNote || null
    };

    if (
      q.localImageBlob &&
      typeof q.localImageBlob.arrayBuffer === "function" &&
      q.localImageBlob.size <= 1.2 * 1024 * 1024
    ) {
      const mime = String(q.localImageBlob.type || "image/jpeg").toLowerCase();
      if (allowedImgMimes.has(mime)) {
        try {
          const ab = await q.localImageBlob.arrayBuffer();
          item.imageBase64 = arrayBufferToBase64(ab);
          item.imageMimeType = mime;
        } catch {
          // Tiếp tục giải bằng text nếu không đọc được blob cục bộ
        }
      }
    }
    preparedItems.push(item);
  }

  const queue = [...chunkQuestionsForSolving(preparedItems, batchSize)];
  const totalTarget = preparedItems.length;
  let solvedSoFar = 0;
  let completedSteps = 0;
  const allSolutions = [];
  let poweredBy = "gemini-4-hydrogen";

  while (queue.length > 0) {
    const batch = queue.shift();
    const totalEstimatedSteps = completedSteps + queue.length + 1;
    const pct = Math.min(92, Math.max(8, Math.round((solvedSoFar / totalTarget) * 90)));

    onProgress?.({
      currentBatch: completedSteps + 1,
      totalBatches: totalEstimatedSteps,
      solvedSoFar,
      totalTarget,
      percent: pct,
      message: `AI đang giải ${batch.length} câu hỏi (lượt ${completedSteps + 1}/${totalEstimatedSteps} · ${solvedSoFar}/${totalTarget} câu)…`
    });

    let batchRes;
    try {
      batchRes = await callSolveQuestionsAiEndpoint(idToken, {
        subject,
        gradeLevel,
        questions: batch
      });
    } catch (batchErr) {
      const splitBatches =
        isTimeoutOrOverloadError(batchErr) && batch.length > 1
          ? [batch.slice(0, Math.ceil(batch.length / 2)), batch.slice(Math.ceil(batch.length / 2))]
          : null;
      if (splitBatches) {
        queue.unshift(...splitBatches);
        onProgress?.({
          currentBatch: completedSteps + 1,
          totalBatches: completedSteps + queue.length,
          solvedSoFar,
          totalTarget,
          percent: pct,
          message: "Lượt giải nhiều câu phức tạp vượt 60 giây, đang tự động tách nhỏ để giải tiếp…"
        });
        continue;
      }
      throw batchErr;
    }

    completedSteps += 1;
    if (batchRes?.poweredBy) poweredBy = batchRes.poweredBy;
    if (Array.isArray(batchRes?.solutions) && batchRes.solutions.length > 0) {
      allSolutions.push(...batchRes.solutions);
      solvedSoFar += batch.length;
    } else {
      solvedSoFar += batch.length;
    }
  }

  const merged = applyAiSolvedAnswersToQuestions(list, allSolutions);
  onProgress?.({
    currentBatch: completedSteps,
    totalBatches: completedSteps,
    solvedSoFar: totalTarget,
    totalTarget,
    percent: 100,
    message: `Hoàn tất: AI đã giải ${merged.solvedCount}/${totalTarget} câu hỏi.`
  });

  return {
    ...merged,
    poweredBy
  };
}
