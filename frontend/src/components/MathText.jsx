import React, { useMemo } from "react";
import katex from "katex";
import { repairJsonEscapedLatex } from "../../api/_latexRepair.js";
import { tokenizeInlineFormatting } from "../utils/inlineFormat.js";

// Tách chuỗi hỗn hợp văn bản tiếng Việt + công thức LaTeX ($$...$$, \[...\], $...$, \(...\))
function tokenizeMath(input) {
  if (input === null || input === undefined) return [];
  const text = repairJsonEscapedLatex(String(input));
  if (!text) return [];

  const tokens = [];
  // Ưu tiên khớp khối $$...$$ và \[...\] trước, sau đó mới tới cùng dòng $...$ và \(...\)
  const pattern =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$(?!\$)((?:\\\$|[^$\n])+?)(?<!\\)\$/g;

  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: "text",
        value: text.slice(lastIndex, match.index).replace(/\\\$/g, "$")
      });
    }

    const displayFormula = match[1] ?? match[2];
    const inlineFormula = match[3] ?? match[4];

    if (displayFormula !== undefined) {
      tokens.push({
        type: "math",
        display: true,
        value: displayFormula.trim()
      });
    } else if (inlineFormula !== undefined) {
      tokens.push({
        type: "math",
        display: false,
        value: inlineFormula.trim()
      });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({
      type: "text",
      value: text.slice(lastIndex).replace(/\\\$/g, "$")
    });
  }

  return tokens;
}

function renderTextWithPlaceholders(value, keyPrefix) {
  const placeholderRegex = /(\[Cần chèn ảnh[^\]]+\])/g;
  if (!placeholderRegex.test(value)) {
    return <React.Fragment key={keyPrefix}>{value}</React.Fragment>;
  }
  const parts = value.split(placeholderRegex);
  return parts.map((part, subIdx) => {
    if (!part) return null;
    if (part.startsWith("[Cần chèn ảnh") && part.endsWith("]")) {
      return (
        <span
          key={`${keyPrefix}-ph-${subIdx}`}
          className="image-placeholder-box"
          role="note"
        >
          <span className="image-placeholder-label">Khung giữ chỗ hình vẽ / đồ thị</span>
          <span className="image-placeholder-desc">{part}</span>
        </span>
      );
    }
    const trimmed = part.replace(/^\n+|\n+$/g, (m) => (m.length > 1 ? "\n" : m));
    if (!trimmed) return null;
    return <React.Fragment key={`${keyPrefix}-tx-${subIdx}`}>{trimmed}</React.Fragment>;
  });
}

function renderMathOnlySegment(segment, keyPrefix) {
  const tokens = tokenizeMath(segment);
  return tokens.map((tok, idx) => {
    if (tok.type === "text") {
      return (
        <React.Fragment key={`${keyPrefix}-${idx}`}>
          {renderTextWithPlaceholders(tok.value, `${keyPrefix}-${idx}`)}
        </React.Fragment>
      );
    }

    const html = katex.renderToString(tok.value, {
      displayMode: tok.display,
      throwOnError: false,
      strict: false,
      trust: false
    });

    if (tok.display) {
      return (
        <span
          key={`${keyPrefix}-${idx}`}
          className="math-block"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }

    return (
      <span
        key={`${keyPrefix}-${idx}`}
        className="math-inline"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  });
}

function renderFormattedNodes(nodes, keyPrefix) {
  return nodes.map((node, idx) => {
    const k = `${keyPrefix}-f-${idx}`;
    if (node.type === "bold") {
      return (
        <strong key={k} className="rt-bold">
          {renderFormattedNodes(node.children, k)}
        </strong>
      );
    }
    if (node.type === "underline") {
      return (
        <u key={k} className="rt-underline">
          {renderFormattedNodes(node.children, k)}
        </u>
      );
    }
    return (
      <React.Fragment key={k}>
        {renderMathOnlySegment(node.value, k)}
      </React.Fragment>
    );
  });
}

function renderInlineMathSegment(segment, keyPrefix) {
  const formatted = tokenizeInlineFormatting(segment);
  return renderFormattedNodes(formatted, keyPrefix);
}

function splitMarkdownTableRow(line) {
  const trimmed = String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "");
  const cells = [];
  let buf = "";
  let inMath = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const prev = i > 0 ? trimmed[i - 1] : "";
    if (ch === "$" && prev !== "\\") {
      inMath = !inMath;
      buf += ch;
      continue;
    }
    if (ch === "|" && prev !== "\\" && !inMath) {
      cells.push(buf.replace(/\\\|/g, "|").trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.replace(/\\\|/g, "|").trim());
  return cells;
}

function isMarkdownDividerRow(line) {
  const cells = splitMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTextAndTables(rawText) {
  const lines = String(rawText || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let textBuf = [];
  let i = 0;

  const flushText = () => {
    if (textBuf.length > 0) {
      blocks.push({ type: "text", value: textBuf.join("\n") });
      textBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i].trim();
    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : "";
    if (
      line.startsWith("|") &&
      line.endsWith("|") &&
      nextLine.startsWith("|") &&
      nextLine.endsWith("|") &&
      isMarkdownDividerRow(nextLine)
    ) {
      flushText();
      const headers = splitMarkdownTableRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine.startsWith("|") || !rowLine.endsWith("|")) break;
        rows.push(splitMarkdownTableRow(rowLine));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }
    textBuf.push(lines[i]);
    i += 1;
  }
  flushText();
  return blocks;
}

export const MathText = React.memo(function MathText({ text, className = "" }) {
  const rendered = useMemo(() => {
    const raw = String(text ?? "");
    if (!raw.includes("\n|")) {
      return renderInlineMathSegment(raw, "m");
    }
    const blocks = splitTextAndTables(raw);
    return blocks.map((blk, bIdx) => {
      if (blk.type === "table") {
        return (
          <div key={`tbl-${bIdx}`} className="math-table-wrap">
            <table className="math-data-table">
              <thead>
                <tr>
                  {blk.headers.map((h, hIdx) => (
                    <th key={hIdx}>{renderInlineMathSegment(h, `th-${bIdx}-${hIdx}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {blk.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {blk.headers.map((_, cIdx) => (
                      <td key={cIdx}>
                        {renderInlineMathSegment(row[cIdx] || "", `td-${bIdx}-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      return (
        <React.Fragment key={`txt-${bIdx}`}>
          {renderInlineMathSegment(blk.value, `t-${bIdx}`)}
        </React.Fragment>
      );
    });
  }, [text]);

  if (!text && text !== 0) return null;
  return <span className={`math-text ${className}`.trim()}>{rendered}</span>;
});

export default MathText;
