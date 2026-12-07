import React, { useMemo } from "react";
import katex from "katex";

// Tách chuỗi hỗn hợp văn bản tiếng Việt + công thức LaTeX ($$...$$, \[...\], $...$, \(...\))
function tokenizeMath(input) {
  if (input === null || input === undefined) return [];
  const text = String(input);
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

export const MathText = React.memo(function MathText({ text, className = "" }) {
  const rendered = useMemo(() => {
    const tokens = tokenizeMath(text);
    return tokens.map((tok, idx) => {
      if (tok.type === "text") {
        return <React.Fragment key={idx}>{renderTextWithPlaceholders(tok.value, idx)}</React.Fragment>;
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
            key={idx}
            className="math-block"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }

      return (
        <span
          key={idx}
          className="math-inline"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    });
  }, [text]);

  if (!text && text !== 0) return null;
  return <span className={`math-text ${className}`.trim()}>{rendered}</span>;
});

export default MathText;
