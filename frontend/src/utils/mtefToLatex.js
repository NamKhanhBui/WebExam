// Bộ giải mã thuần JavaScript cho công thức MathType (OLE2 Compound File -> Equation Native -> MTEF v3/v5 -> LaTeX KaTeX)
// Không phụ thuộc thư viện ngoài; an toàn với tệp nhị phân lỗi nhờ kiểm tra biên chặt chẽ.

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

// Bảng ánh xạ mã MTCode (Unicode / Symbol / MT Extra) sang LaTeX chuẩn KaTeX
const MTCODE_TO_LATEX = {
  0x0020: " ",
  0x00a0: " ",
  0x00b0: "^{\\circ}",
  0x00b1: " \\pm ",
  0x00b7: " \\cdot ",
  0x00d7: " \\times ",
  0x00f7: " \\div ",
  // Greek uppercase
  0x0393: "\\Gamma ",
  0x0394: "\\Delta ",
  0x0398: "\\Theta ",
  0x039b: "\\Lambda ",
  0x039e: "\\Xi ",
  0x03a0: "\\Pi ",
  0x03a3: "\\Sigma ",
  0x03a5: "\\Upsilon ",
  0x03a6: "\\Phi ",
  0x03a8: "\\Psi ",
  0x03a9: "\\Omega ",
  // Greek lowercase
  0x03b1: "\\alpha ",
  0x03b2: "\\beta ",
  0x03b3: "\\gamma ",
  0x03b4: "\\delta ",
  0x03b5: "\\varepsilon ",
  0x03b6: "\\zeta ",
  0x03b7: "\\eta ",
  0x03b8: "\\theta ",
  0x03b9: "\\iota ",
  0x03ba: "\\kappa ",
  0x03bb: "\\lambda ",
  0x03bc: "\\mu ",
  0x03bd: "\\nu ",
  0x03be: "\\xi ",
  0x03c0: "\\pi ",
  0x03c1: "\\rho ",
  0x03c2: "\\varsigma ",
  0x03c3: "\\sigma ",
  0x03c4: "\\tau ",
  0x03c5: "\\upsilon ",
  0x03c6: "\\varphi ",
  0x03c7: "\\chi ",
  0x03c8: "\\psi ",
  0x03c9: "\\omega ",
  0x03d1: "\\vartheta ",
  0x03d5: "\\phi ",
  0x03d6: "\\varpi ",
  // Punctuation / Primes / Ellipsis / Unicode spaces
  0x2002: "\\;",
  0x2003: "\\quad ",
  0x2004: "\\;",
  0x2005: "\\,",
  0x2006: "\\,",
  0x2009: "\\,",
  0x200a: "\\,",
  0x2026: "\\ldots ",
  0x2032: "'",
  0x2033: "''",
  0x2034: "'''",
  // MathType MTCode PUA spaces (0xEF00..0xEF08)
  0xef00: "",
  0xef01: "\\,",
  0xef02: "\\,",
  0xef03: "\\;",
  0xef04: "\\quad ",
  0xef05: "\\qquad ",
  0xef06: "\\,",
  0xef07: "\\;",
  0xef08: "\\quad ",
  // Blackboard bold sets
  0x2102: "\\mathbb{C}",
  0x2115: "\\mathbb{N}",
  0x211a: "\\mathbb{Q}",
  0x211d: "\\mathbb{R}",
  0x2124: "\\mathbb{Z}",
  // Arrows
  0x2190: " \\leftarrow ",
  0x2192: " \\to ",
  0x2194: " \\leftrightarrow ",
  0x21d0: " \\Leftarrow ",
  0x21d2: " \\Rightarrow ",
  0x21d4: " \\Leftrightarrow ",
  // Math operators & relations
  0x2200: "\\forall ",
  0x2202: "\\partial ",
  0x2203: "\\exists ",
  0x2205: "\\emptyset ",
  0x2207: "\\nabla ",
  0x2208: " \\in ",
  0x2209: " \\notin ",
  0x220f: "\\prod ",
  0x2211: "\\sum ",
  0x2212: "-",
  0x2213: " \\mp ",
  0x2217: " \\cdot ",
  0x2218: " \\circ ",
  0x2219: " \\cdot ",
  0x221a: "\\sqrt",
  0x221d: " \\propto ",
  0x221e: "\\infty ",
  0x2220: "\\angle ",
  0x2223: " \\mid ",
  0x2225: " \\parallel ",
  0x2227: " \\wedge ",
  0x2228: " \\vee ",
  0x2229: " \\cap ",
  0x222a: " \\cup ",
  0x222b: "\\int ",
  0x222c: "\\iint ",
  0x222d: "\\iiint ",
  0x222e: "\\oint ",
  0x2234: "\\therefore ",
  0x2235: "\\because ",
  0x223c: " \\sim ",
  0x2245: " \\cong ",
  0x2248: " \\approx ",
  0x2260: " \\ne ",
  0x2261: " \\equiv ",
  0x2264: " \\le ",
  0x2265: " \\ge ",
  0x226a: " \\ll ",
  0x226b: " \\gg ",
  0x2282: " \\subset ",
  0x2283: " \\supset ",
  0x2284: " \\not\\subset ",
  0x2286: " \\subseteq ",
  0x2287: " \\supseteq ",
  0x22a5: " \\perp ",
  0x22c5: " \\cdot ",
  0x22ef: "\\cdots ",
  // PUA Symbol font codes (0xF020..0xF0FF)
  0xf022: "\\forall ",
  0xf024: "\\exists ",
  0xf027: " \\ni ",
  0xf02a: " \\cdot ",
  0xf02d: "-",
  0xf03d: "=",
  0xf044: "\\Delta ",
  0xf047: "\\Gamma ",
  0xf04c: "\\Lambda ",
  0xf050: "\\Pi ",
  0xf051: "\\Theta ",
  0xf053: "\\Sigma ",
  0xf057: "\\Omega ",
  0xf059: "\\Psi ",
  0xf05c: "\\therefore ",
  0xf05e: "\\perp ",
  0xf061: "\\alpha ",
  0xf062: "\\beta ",
  0xf063: "\\chi ",
  0xf064: "\\delta ",
  0xf065: "\\varepsilon ",
  0xf066: "\\varphi ",
  0xf067: "\\gamma ",
  0xf068: "\\eta ",
  0xf069: "\\iota ",
  0xf06b: "\\kappa ",
  0xf06c: "\\lambda ",
  0xf06d: "\\mu ",
  0xf06e: "\\nu ",
  0xf070: "\\pi ",
  0xf071: "\\theta ",
  0xf072: "\\rho ",
  0xf073: "\\sigma ",
  0xf074: "\\tau ",
  0xf075: "\\upsilon ",
  0xf077: "\\omega ",
  0xf078: "\\xi ",
  0xf079: "\\psi ",
  0xf07a: "\\zeta ",
  0xf0a2: "'",
  0xf0a3: " \\le ",
  0xf0a5: "\\infty ",
  0xf0ab: " \\leftrightarrow ",
  0xf0ac: " \\leftarrow ",
  0xf0ae: " \\to ",
  0xf0b0: "^{\\circ}",
  0xf0b1: " \\pm ",
  0xf0b2: "''",
  0xf0b3: " \\ge ",
  0xf0b4: " \\times ",
  0xf0b5: " \\propto ",
  0xf0b6: "\\partial ",
  0xf0b7: " \\cdot ",
  0xf0b8: " \\div ",
  0xf0b9: " \\ne ",
  0xf0ba: " \\equiv ",
  0xf0bb: " \\approx ",
  0xf0bc: "\\ldots ",
  0xf0c6: "\\emptyset ",
  0xf0c7: " \\cap ",
  0xf0c8: " \\cup ",
  0xf0c9: " \\supset ",
  0xf0ca: " \\supseteq ",
  0xf0cb: " \\not\\subset ",
  0xf0cc: " \\subset ",
  0xf0cd: " \\subseteq ",
  0xf0ce: " \\in ",
  0xf0cf: " \\notin ",
  0xf0d0: "\\angle ",
  0xf0d1: "\\nabla ",
  0xf0d5: "\\prod ",
  0xf0d6: "\\sqrt",
  0xf0d7: " \\cdot ",
  0xf0d9: " \\wedge ",
  0xf0da: " \\vee ",
  0xf0db: " \\Leftrightarrow ",
  0xf0dc: " \\Leftarrow ",
  0xf0de: " \\Rightarrow ",
  0xf0e5: "\\sum ",
  0xf0f2: "\\int "
};

function isOle2Container(bytes) {
  if (!bytes || bytes.length < 512) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function readSectorChain(bytes, fat, startSector, sectorSize, maxSize) {
  const chunks = [];
  let total = 0;
  let sec = startSector;
  const visited = new Set();

  while (sec < 0xfffffffa && !visited.has(sec)) {
    visited.add(sec);
    const offset = (sec + 1) * sectorSize;
    if (offset < 0 || offset >= bytes.length) break;
    const end = Math.min(bytes.length, offset + sectorSize);
    chunks.push(bytes.subarray(offset, end));
    total += end - offset;
    if (maxSize !== undefined && total >= maxSize) break;
    sec = fat[sec] ?? ENDOFCHAIN;
  }

  const outLen = maxSize !== undefined ? Math.min(total, maxSize) : total;
  const out = new Uint8Array(outLen);
  let pos = 0;
  for (const ch of chunks) {
    const take = Math.min(ch.length, outLen - pos);
    if (take <= 0) break;
    out.set(ch.subarray(0, take), pos);
    pos += take;
  }
  return out;
}

function readMiniChain(miniStream, miniFat, startSector, miniSectorSize, size) {
  const out = new Uint8Array(Math.max(0, size));
  let pos = 0;
  let sec = startSector;
  const visited = new Set();

  while (sec < 0xfffffffa && pos < size && !visited.has(sec)) {
    visited.add(sec);
    const offset = sec * miniSectorSize;
    if (offset < 0 || offset >= miniStream.length) break;
    const take = Math.min(miniSectorSize, miniStream.length - offset, size - pos);
    out.set(miniStream.subarray(offset, offset + take), pos);
    pos += take;
    sec = miniFat[sec] ?? ENDOFCHAIN;
  }
  return out.subarray(0, pos);
}

/**
 * Trích xuất luồng "Equation Native" từ tệp OLE2 Compound File Binary (oleObject*.bin).
 * Hỗ trợ cả trường hợp nhúng trực tiếp EQNOLEFILEHDR không bọc OLE2.
 */
export function extractEquationNativeStream(inputBytes) {
  if (!inputBytes || inputBytes.length < 16) return null;
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);

  if (isOle2Container(bytes)) {
    try {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const sectorShift = dv.getUint16(0x1e, true);
      const miniSectorShift = dv.getUint16(0x20, true);
      const sectorSize = 1 << (sectorShift >= 9 && sectorShift <= 12 ? sectorShift : 9);
      const miniSectorSize = 1 << (miniSectorShift >= 4 && miniSectorShift <= 9 ? miniSectorShift : 6);

      const dirFirstSector = dv.getUint32(0x30, true);
      const miniCutoff = dv.getUint32(0x38, true) || 4096;
      const miniFatFirstSector = dv.getUint32(0x3c, true);
      const difatFirstSector = dv.getUint32(0x44, true);
      const difatCount = dv.getUint32(0x48, true);

      // 1. Thu thập danh sách FAT sector từ header (109 mục đầu) + chuỗi DIFAT
      const fatSectors = [];
      for (let i = 0; i < 109; i++) {
        const s = dv.getUint32(0x4c + i * 4, true);
        if (s < 0xfffffffa) fatSectors.push(s);
      }
      let difatSec = difatFirstSector;
      const visitedDifat = new Set();
      for (let d = 0; d < difatCount && difatSec < 0xfffffffa && !visitedDifat.has(difatSec); d++) {
        visitedDifat.add(difatSec);
        const off = (difatSec + 1) * sectorSize;
        if (off + sectorSize > bytes.length) break;
        const perSec = sectorSize / 4 - 1;
        for (let i = 0; i < perSec; i++) {
          const s = dv.getUint32(off + i * 4, true);
          if (s < 0xfffffffa) fatSectors.push(s);
        }
        difatSec = dv.getUint32(off + perSec * 4, true);
      }

      // 2. Dựng bảng FAT
      const entriesPerSector = sectorSize / 4;
      const fat = new Uint32Array(fatSectors.length * entriesPerSector);
      for (let i = 0; i < fatSectors.length; i++) {
        const off = (fatSectors[i] + 1) * sectorSize;
        if (off + sectorSize > bytes.length) continue;
        for (let j = 0; j < entriesPerSector; j++) {
          fat[i * entriesPerSector + j] = dv.getUint32(off + j * 4, true);
        }
      }

      // 3. Đọc bảng Directory (mỗi entry 128 bytes)
      const dirBytes = readSectorChain(bytes, fat, dirFirstSector, sectorSize);
      const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
      const numEntries = Math.floor(dirBytes.length / 128);

      let rootStart = ENDOFCHAIN;
      let rootSize = 0;
      let eqEntry = null;

      for (let i = 0; i < numEntries; i++) {
        const base = i * 128;
        const objType = dirBytes[base + 66];
        if (objType === 0) continue;
        const nameLen = Math.min(64, dirView.getUint16(base + 64, true));
        let name = "";
        for (let c = 0; c + 2 <= nameLen; c += 2) {
          const code = dirView.getUint16(base + c, true);
          if (code === 0) break;
          name += String.fromCharCode(code);
        }
        const startSec = dirView.getUint32(base + 116, true);
        const streamSize = dirView.getUint32(base + 120, true);

        if (objType === 5) {
          rootStart = startSec;
          rootSize = streamSize;
        } else if (objType === 2 && name.toLowerCase() === "equation native") {
          eqEntry = { startSec, streamSize };
        }
      }

      if (eqEntry && eqEntry.streamSize > 0) {
        if (eqEntry.streamSize < miniCutoff && rootStart < 0xfffffffa) {
          const miniStream = readSectorChain(bytes, fat, rootStart, sectorSize, rootSize);
          const miniFatBytes =
            miniFatFirstSector < 0xfffffffa
              ? readSectorChain(bytes, fat, miniFatFirstSector, sectorSize)
              : new Uint8Array(0);
          const miniFatView = new DataView(
            miniFatBytes.buffer,
            miniFatBytes.byteOffset,
            miniFatBytes.byteLength
          );
          const miniFat = new Uint32Array(Math.floor(miniFatBytes.length / 4));
          for (let i = 0; i < miniFat.length; i++) {
            miniFat[i] = miniFatView.getUint32(i * 4, true);
          }
          return readMiniChain(
            miniStream,
            miniFat,
            eqEntry.startSec,
            miniSectorSize,
            eqEntry.streamSize
          );
        }
        return readSectorChain(bytes, fat, eqEntry.startSec, sectorSize, eqEntry.streamSize);
      }
    } catch {
      // Fallback sang quét chữ ký EQNOLEFILEHDR bên dưới
    }
  }

  // Dự phòng: quét chữ ký EQNOLEFILEHDR (cbHdr = 28 -> 1C 00 00 00 hoặc 1C 00) + MTEF v3/v5
  for (let i = 0; i + 34 < bytes.length; i++) {
    if (
      bytes[i] === 0x1c &&
      bytes[i + 1] === 0x00 &&
      bytes[i + 2] === 0x00 &&
      bytes[i + 3] === 0x00 &&
      (bytes[i + 28] === 0x05 || bytes[i + 28] === 0x03)
    ) {
      return bytes.subarray(i);
    }
  }

  return null;
}

class MtefReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
    this.partial = false;
    this.mtefVer = 5;
  }

  eof() {
    return this.pos >= this.bytes.length;
  }

  readU8() {
    if (this.pos >= this.bytes.length) return 0;
    return this.bytes[this.pos++];
  }

  readU16() {
    if (this.pos + 2 > this.bytes.length) {
      this.pos = this.bytes.length;
      return 0;
    }
    const val = this.bytes[this.pos] | (this.bytes[this.pos + 1] << 8);
    this.pos += 2;
    return val;
  }

  readSignedInt() {
    const b = this.readU8();
    if (b === 0xff) {
      const lo = this.readU8();
      const hi = this.readU8();
      const u = lo | (hi << 8);
      return u >= 0x8000 ? u - 0x10000 : u;
    }
    return b - 128;
  }

  readUnsignedInt() {
    const b = this.readU8();
    if (b === 0xff) return this.readU16();
    return b;
  }

  readNudge() {
    const dx = this.readU8();
    const dy = this.readU8();
    if (dx === 128 && dy === 128) {
      this.readU16();
      this.readU16();
    }
  }

  readNullTerminatedString() {
    let s = "";
    while (!this.eof()) {
      const b = this.readU8();
      if (b === 0) break;
      s += String.fromCharCode(b);
    }
    return s;
  }

  skipRuler() {
    const nStops = this.readU8();
    this.pos = Math.min(this.bytes.length, this.pos + nStops * 3);
  }

  skipEqnPrefs() {
    this.readU8(); // options
    // 3 mảng nibble-encoded: sizes, spaces, styles
    const skipNibbleArray = () => {
      const count = this.readU8();
      let seen = 0;
      while (!this.eof() && seen < count) {
        const b = this.readU8();
        const hi = (b >> 4) & 0x0f;
        const lo = b & 0x0f;
        if (hi === 0x0f) seen++;
        if (seen < count && lo === 0x0f) seen++;
      }
    };
    skipNibbleArray();
    skipNibbleArray();
    const styleCount = this.readU8();
    for (let i = 0; i < styleCount && !this.eof(); i++) {
      const fontIdx = this.readUnsignedInt();
      if (fontIdx !== 0) {
        this.readU8(); // charStyle
      }
    }
  }

  readVariation() {
    const b0 = this.readU8();
    if (b0 & 0x80) {
      const b1 = this.readU8();
      return (b0 & 0x7f) | (b1 << 8);
    }
    return b0;
  }

  mapMtCode(mtcode, char8) {
    if (mtcode && MTCODE_TO_LATEX[mtcode] !== undefined) {
      return MTCODE_TO_LATEX[mtcode];
    }
    if (mtcode >= 0x20 && mtcode <= 0x7e) {
      const ch = String.fromCharCode(mtcode);
      if (ch === "{" || ch === "}") return `\\${ch}`;
      if (ch === "%" || ch === "#" || ch === "&") return `\\${ch}`;
      return ch;
    }
    // Loại trừ hoàn toàn vùng Unicode Private Use Area (0xE000..0xF8FF) để tránh ký tự rác làm KaTeX báo lỗi đỏ
    if (mtcode > 0x7e && mtcode < 0xe000) {
      return String.fromCharCode(mtcode);
    }
    if (char8 >= 0x20 && char8 <= 0x7e) {
      return String.fromCharCode(char8);
    }
    return "";
  }

  applyEmbellishments(baseChar, embellTypes) {
    let out = baseChar;
    for (const emb of embellTypes) {
      switch (emb) {
        case 2: // emb1DOT
          out = `\\dot{${out}}`;
          break;
        case 3: // emb2DOT
          out = `\\ddot{${out}}`;
          break;
        case 4: // emb3DOT
          out = `\\dddot{${out}}`;
          break;
        case 5: // emb1PRIME
          out = `${out}'`;
          break;
        case 6: // emb2PRIME
          out = `${out}''`;
          break;
        case 8: // embTILDE (MTEF official = 8)
          out = `\\tilde{${out}}`;
          break;
        case 9: // embHAT (MTEF official = 9)
          out = `\\hat{${out}}`;
          break;
        case 10: // embNOT (MTEF official = 10)
          out = `\\not{${out}}`;
          break;
        case 11: // embRARROW (MTEF official = 11)
        case 14: // embR1ARROW (right harpoon arrow, commonly used for vectors)
          out = `\\vec{${out}}`;
          break;
        case 12: // embLARROW (MTEF official = 12)
        case 15: // embL1ARROW
          out = `\\overleftarrow{${out}}`;
          break;
        case 13: // embBARROW (MTEF official = 13)
          out = `\\overleftrightarrow{${out}}`;
          break;
        case 17: // embOBAR (MTEF official = 17)
          out = `\\overline{${out}}`;
          break;
        case 18: // embFROWN
          out = `\\overset{\\frown}{${out}}`;
          break;
        case 19: // embSMILE
          out = `\\overset{\\smile}{${out}}`;
          break;
        case 28: // embU_BAR
          out = `\\underline{${out}}`;
          break;
        case 32: // embU_RARROW
        case 35: // embU_R1ARROW
          out = `\\underrightarrow{${out}}`;
          break;
        case 33: // embU_LARROW
        case 36: // embU_L1ARROW
          out = `\\underleftarrow{${out}}`;
          break;
        case 34: // embU_BARROW
          out = `\\underleftrightarrow{${out}}`;
          break;
        case 37: // emb3PRIME (MTEF official = 37)
          out = `${out}'''`;
          break;
        default:
          break;
      }
    }
    return out;
  }

  skipMetaRecord(recType) {
    if (recType === 7) {
      this.skipRuler();
      return true;
    }
    if (recType === 8) {
      // FONT_STYLE_DEF
      this.readUnsignedInt();
      this.readU8();
      return true;
    }
    if (recType === 9) {
      // SIZE
      const lsize = this.readU8();
      if (lsize === 100 || lsize === 101) {
        this.readU16();
      } else {
        this.readU8();
      }
      return true;
    }
    if (recType >= 10 && recType <= 14) {
      // FULL, SUB, SUB2, SYM, SUBSYM — không có dữ liệu đi kèm
      return true;
    }
    if (recType === 15) {
      // COLOR
      this.readUnsignedInt();
      return true;
    }
    if (recType === 16) {
      // COLOR_DEF
      const opts = this.readU8();
      const comps = opts & 0x01 ? 4 : 3; // CMYK vs RGB
      for (let i = 0; i < comps; i++) this.readU16();
      if (opts & 0x04) this.readNullTerminatedString();
      return true;
    }
    if (recType === 17) {
      // FONT_DEF
      this.readUnsignedInt();
      this.readNullTerminatedString();
      return true;
    }
    if (recType === 18) {
      // EQN_PREFS
      this.skipEqnPrefs();
      return true;
    }
    if (recType === 19) {
      // ENCODING_DEF
      this.readNullTerminatedString();
      return true;
    }
    return false;
  }

  readEmbellList() {
    const list = [];
    let guard = 0;
    while (!this.eof() && guard++ < 64) {
      const tag = this.readU8();
      if (this.mtefVer >= 5 && tag >= 100) {
        const skipLen = this.readUnsignedInt();
        this.pos = Math.min(this.bytes.length, this.pos + skipLen);
        continue;
      }
      const recType = this.mtefVer >= 5 ? tag : tag & 0x0f;
      if (recType === 0) break;
      if (recType === 6) {
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (opts & 0x08) this.readNudge();
        const embellType = this.readU8();
        list.push(embellType);
      } else if (this.skipMetaRecord(recType)) {
        continue;
      } else {
        this.partial = true;
        break;
      }
    }
    return list;
  }

  renderTemplate(selector, variation, slots) {
    const s = (i) => (slots[i] || "").trim();
    const s0 = s(0);
    const s1 = s(1);
    const s2 = s(2);

    switch (selector) {
      case 0: // tmANGLE
        return `\\left\\langle ${s0} \\right\\rangle`;
      case 1: // tmPAREN
        return `\\left(${s0}\\right)`;
      case 2: {
        // tmBRACE: nếu ngoặc nhọn mở bên trái chứa nhiều dòng (PILE) -> \begin{cases}
        const hasLeft = variation === 0 || Boolean(variation & 0x01);
        const hasRight = variation === 0 || Boolean(variation & 0x02);
        if (hasLeft && !hasRight && s0.includes("\\\\")) {
          return `\\begin{cases} ${s0} \\end{cases}`;
        }
        const l = hasLeft ? "\\{" : ".";
        const r = hasRight ? "\\}" : ".";
        return `\\left${l}${s0}\\right${r}`;
      }
      case 3: {
        // tmBRACK: ngoặc vuông mở bên trái chứa nhiều dòng (phương trình "hoặc")
        const hasLeft = variation === 0 || Boolean(variation & 0x01);
        const hasRight = variation === 0 || Boolean(variation & 0x02);
        if (hasLeft && !hasRight && s0.includes("\\\\")) {
          return `\\left[ \\begin{aligned} ${s0} \\end{aligned} \\right.`;
        }
        const l = hasLeft ? "[" : ".";
        const r = hasRight ? "]" : ".";
        return `\\left${l}${s0}\\right${r}`;
      }
      case 4: // tmBAR
        return `\\left|${s0}\\right|`;
      case 5: // tmDBAR
        return `\\left\\|${s0}\\right\\|`;
      case 6: // tmFLOOR
        return `\\left\\lfloor ${s0} \\right\\rfloor`;
      case 7: // tmCEIL
        return `\\left\\lceil ${s0} \\right\\rceil`;
      case 8: // tmLBLB [a, b[
        return `\\left[${s0}\\right[`;
      case 9: // tmRBRB ]a, b]
        return `\\left]${s0}\\right]`;
      case 10: // tmROOT (MTEF 5 official selector = 10)
        return s1 ? `\\sqrt[${s1}]{${s0}}` : `\\sqrt{${s0}}`;
      case 11: // tmFRACT (MTEF 5 official selector = 11)
        return `\\frac{${s0}}{${s1}}`;
      case 12: // tmUBAR
        return `\\underline{${s0}}`;
      case 13: // tmOBAR
      case 41:
      case 42:
        return `\\overline{${s0}}`;
      case 14: {
        // tmARROW (mũi tên phản ứng hóa học hoặc vectơ trên)
        if (s1 && s0) return `\\xrightarrow[${s1}]{${s0}}`;
        if (s0) return `\\xrightarrow{${s0}}`;
        return "\\to ";
      }
      case 15:
      case 21: {
        // tmINTEG (15) / tmINTOP (21)
        let op = "\\int";
        if ((variation & 0x03) === 0x02) op = "\\iint";
        else if ((variation & 0x03) === 0x03) op = "\\iiint";
        else if (variation & 0x04) op = "\\oint";
        return `${op}${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      }
      case 16:
      case 22: // tmSUM (16) / tmSUMOP (22)
        return `\\sum${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      case 17: // tmPROD
        return `\\prod${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      case 18: // tmCOPROD
        return `\\coprod${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      case 19: // tmUNION
        return `\\bigcup${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      case 20: // tmINTER
        return `\\bigcap${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}${s0 ? ` ${s0}` : ""}`;
      case 23: // tmLIM
        return `${s0 || "\\lim"}${s1 ? `_{${s1}}` : ""}${s2 ? `^{${s2}}` : ""}`;
      case 24: // tmHBRACE
        return variation & 0x01
          ? `\\overbrace{${s0}}^{${s1}}`
          : `\\underbrace{${s0}}_{${s1}}`;
      case 25: // tmHBRACK
        return s0;
      case 26: // tmLDIV
        return s1 ? `\\frac{${s0}}{${s1}}` : s0;
      case 27: // tmSUB
        return s0 || s1 ? `_{${s0 || s1}}` : "";
      case 28: // tmSUP
        return s0 || s1 ? `^{${s0 || s1}}` : "";
      case 29: // tmSUBSUP
        return `${s0 ? `_{${s0}}` : ""}${s1 ? `^{${s1}}` : ""}`;
      case 30: // tmDIRAC
        return `\\left\\langle ${s0} \\mid ${s1} \\right\\rangle`;
      case 31: {
        // tmVEC: variation bits (0x01=left, 0x02=right, 0x04=harpoon, 0x08=under)
        const dir = variation & 0x03;
        const isUnder = Boolean(variation & 0x08);
        if (isUnder) {
          if (dir === 0x01) return `\\underleftarrow{${s0}}`;
          if (dir === 0x03) return `\\underleftrightarrow{${s0}}`;
          return `\\underrightarrow{${s0}}`;
        }
        if (dir === 0x01) return `\\overleftarrow{${s0}}`;
        if (dir === 0x03) return `\\overleftrightarrow{${s0}}`;
        return s0.length === 1 ? `\\vec{${s0}}` : `\\overrightarrow{${s0}}`;
      }
      case 32: // tmTILDE (MTEF 5 official selector = 32)
        return s0.length === 1 ? `\\tilde{${s0}}` : `\\widetilde{${s0}}`;
      case 33: // tmHAT (MTEF 5 official selector = 33)
        return s0.length === 1 ? `\\hat{${s0}}` : `\\widehat{${s0}}`;
      case 34: // tmARC (MTEF 5 official selector = 34)
        return `\\overset{\\frown}{${s0}}`;
      case 37: // tmRBLB ]a, b[
        return `\\left]${s0}\\right[`;
      case 38: // tmLBRP [a, b)
        return `\\left[${s0}\\right)`;
      case 39: // tmLPRB (a, b]
        return `\\left(${s0}\\right]`;
      default:
        return slots.filter(Boolean).join(" ");
    }
  }

  readObjectList(depth = 0) {
    if (depth > 40) {
      this.partial = true;
      return [];
    }
    const items = [];
    let guard = 0;

    while (!this.eof() && guard++ < 4000) {
      const tag = this.readU8();
      // MTEF 5 FUTURE records (tag >= 100): followed by unsigned int byte length to skip cleanly
      if (this.mtefVer >= 5 && tag >= 100) {
        const skipLen = this.readUnsignedInt();
        this.pos = Math.min(this.bytes.length, this.pos + skipLen);
        continue;
      }
      const recType = this.mtefVer >= 5 ? tag : tag & 0x0f;

      if (recType === 0) break; // END

      if (recType === 1) {
        // LINE (MTEF 5 official option bits: 0x01=xfNULL, 0x02=xfRULER, 0x04=xfLSPACE, 0x08=xfLMOVE)
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (this.mtefVer >= 5) {
          if (opts & 0x08) this.readNudge();
          if (opts & 0x04) this.readU16(); // xfLSPACE
          if (opts & 0x02) this.skipRuler(); // xfRULER
          if (opts & 0x01) {
            items.push(""); // xfNULL -> ô rỗng, không có END theo sau
            continue;
          }
        } else {
          if (opts & 0x01) this.readNudge();
          if (opts & 0x02) this.readU16();
          if (opts & 0x04) {
            items.push("");
            continue;
          }
        }
        const children = this.readObjectList(depth + 1);
        items.push(children.join(""));
      } else if (recType === 2) {
        // CHAR
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (this.mtefVer >= 5) {
          if (opts & 0x08) this.readNudge();
          this.readSignedInt(); // typeface
          const mtcode = opts & 0x20 ? 0 : this.readU16();
          const char8 = opts & 0x04 ? this.readU8() : 0;
          if (opts & 0x10) this.readU16();
          let ch = this.mapMtCode(mtcode, char8);
          if (opts & 0x01) {
            const embells = this.readEmbellList();
            ch = this.applyEmbellishments(ch, embells);
          }
          items.push(ch);
        } else {
          if (opts & 0x08) this.readNudge();
          this.readU8(); // typeface
          const char16 = this.readU16();
          let ch = this.mapMtCode(char16, char16 & 0xff);
          if (opts & 0x02) {
            const embells = this.readEmbellList();
            ch = this.applyEmbellishments(ch, embells);
          }
          items.push(ch);
        }
      } else if (recType === 3) {
        // TMPL
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (this.mtefVer >= 5 ? opts & 0x08 : opts & 0x01) this.readNudge();
        const selector = this.readU8();
        const variation = this.readVariation();
        this.readU8(); // template-specific options
        const slots = this.readObjectList(depth + 1);
        items.push(this.renderTemplate(selector, variation, slots));
      } else if (recType === 4) {
        // PILE
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (this.mtefVer >= 5) {
          if (opts & 0x08) this.readNudge();
          this.readU8(); // halign
          this.readU8(); // valign
          if (opts & 0x02) this.skipRuler();
        } else {
          if (opts & 0x01) this.readNudge();
          this.readU8();
          this.readU8();
        }
        const lines = this.readObjectList(depth + 1);
        items.push(lines.filter((l) => l !== "").join(" \\\\ "));
      } else if (recType === 5) {
        // MATRIX
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (this.mtefVer >= 5 ? opts & 0x08 : opts & 0x01) this.readNudge();
        this.readU8(); // valign
        this.readU8(); // h_just
        this.readU8(); // v_just
        const rows = this.readU8();
        const cols = this.readU8();
        const rowPartBytes = Math.ceil((rows + 1) / 4);
        const colPartBytes = Math.ceil((cols + 1) / 4);
        this.pos = Math.min(this.bytes.length, this.pos + rowPartBytes + colPartBytes);
        const cells = this.readObjectList(depth + 1);
        if (rows > 0 && cols > 0) {
          const rowStrs = [];
          for (let r = 0; r < rows; r++) {
            const rowCells = [];
            for (let c = 0; c < cols; c++) {
              rowCells.push((cells[r * cols + c] || "").trim());
            }
            rowStrs.push(rowCells.join(" & "));
          }
          items.push(`\\begin{matrix} ${rowStrs.join(" \\\\ ")} \\end{matrix}`);
        }
      } else if (recType === 6) {
        // Standalone EMBELL
        const opts = this.mtefVer >= 5 ? this.readU8() : (tag >> 4) & 0x0f;
        if (opts & 0x08) this.readNudge();
        const embellType = this.readU8();
        if (items.length > 0 && items[items.length - 1]) {
          items[items.length - 1] = this.applyEmbellishments(items[items.length - 1], [embellType]);
        }
      } else if (this.skipMetaRecord(recType)) {
        // Đã bỏ qua bản ghi định dạng (RULER, FONT_STYLE_DEF, SIZE, FULL..SUBSYM, COLOR, COLOR_DEF, FONT_DEF, EQN_PREFS, ENCODING_DEF)
      } else {
        this.partial = true;
        break;
      }
    }

    return items;
  }
}

function postProcessLatex(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";

  // Bảo vệ lớp cuối: loại bỏ mọi ký tự PUA chưa ánh xạ (U+E000..U+F8FF) để KaTeX không bao giờ báo lỗi đỏ
  s = s.replace(/[\uE000-\uF8FF]/g, " ");

  // Chuẩn hóa tên hàm toán học phổ biến nếu chưa có dấu "\" phía trước
  s = s.replace(
    /(^|[^\\a-zA-Z])(sin|cos|tan|cot|arcsin|arccos|arctan|ln|log|lim|max|min)(?![a-zA-Z])/g,
    "$1\\$2"
  );
  // Xử lý trường hợp MathType viết liền hàm lượng giác/logarit với biến đơn (VD: sinx -> \sin x, cosx -> \cos x)
  s = s.replace(
    /(^|[^\\a-zA-Z])(sin|cos|tan|cot|arcsin|arccos|arctan|ln|log)(?=[xyztu](?![a-zA-Z]))/g,
    "$1\\$2 "
  );

  // Dọn các ngoặc nhọn rỗng ở chỉ số hoặc phân số để KaTeX luôn render sạch
  s = s.replace(/\^\{\s*\}/g, "").replace(/_\{\s*\}/g, "");
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

/**
 * Giải mã trực tiếp luồng byte MTEF (đã bỏ EQNOLEFILEHDR) sang { latex, partial }.
 */
export function decodeMtefPayload(mtefBytes) {
  if (!mtefBytes || mtefBytes.length < 6) {
    return { latex: "", partial: true };
  }
  const reader = new MtefReader(mtefBytes);
  const ver = reader.readU8();
  if (ver !== 5 && ver !== 3 && ver !== 2) {
    return { latex: "", partial: true };
  }
  reader.mtefVer = ver;
  reader.readU8(); // platform
  reader.readU8(); // product
  reader.readU8(); // productVer
  reader.readU8(); // productSubVer

  if (ver >= 5) {
    reader.readNullTerminatedString(); // applicationKey (VD: "DSMT4")
    reader.readU8(); // inline / display options
  }

  const parts = reader.readObjectList(0);
  const cleaned = postProcessLatex(parts.join(""));
  return {
    latex: cleaned ? `$${cleaned}$` : "",
    partial: reader.partial || !cleaned
  };
}

/**
 * Giải mã tệp nhị phân OLE2 MathType (word/embeddings/oleObject*.bin) sang LaTeX chuẩn KaTeX.
 * Trả về { latex: "$...$", partial: boolean }.
 */
export function convertMtefOleToLatex(oleBytes) {
  if (!oleBytes || oleBytes.length < 16) {
    return { latex: "", partial: true };
  }
  const eqNative = extractEquationNativeStream(oleBytes);
  if (!eqNative || eqNative.length < 8) {
    return { latex: "", partial: true };
  }

  const dv = new DataView(eqNative.buffer, eqNative.byteOffset, eqNative.byteLength);
  const cbHdr = dv.getUint16(0, true);
  const headerLen = cbHdr >= 4 && cbHdr <= 64 && cbHdr < eqNative.length ? cbHdr : 28;
  const cbObject = headerLen >= 16 ? dv.getUint32(12, true) : 0;

  const endOffset =
    cbObject > 0 && headerLen + cbObject <= eqNative.length
      ? headerLen + cbObject
      : eqNative.length;

  return decodeMtefPayload(eqNative.subarray(headerLen, endOffset));
}
