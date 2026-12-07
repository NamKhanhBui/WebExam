import React from "react";

function sanitizeClientSvg(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!/^<svg[\s>][\s\S]*<\/svg>$/i.test(trimmed)) return "";
  if (/<script|<iframe|<foreignObject|on\w+\s*=|javascript:/i.test(trimmed)) return "";
  return trimmed;
}

// Chỉ hiển thị imageUrl hoặc svgCode; tuyệt đối không bao giờ hiển thị imageNote cho học sinh
export function QuestionMedia({ question, alt = "Hình minh họa câu hỏi" }) {
  if (!question) return null;
  const imgUrl = question.imageUrl || question.image_url || "";
  if (imgUrl) {
    return (
      <figure className="question-figure">
        <img src={imgUrl} alt={alt} decoding="async" />
      </figure>
    );
  }

  const safeSvg = sanitizeClientSvg(question.svgCode || question.svg_code || "");
  if (safeSvg) {
    return (
      <figure
        className="question-figure question-figure-svg"
        role="img"
        aria-label={alt}
        dangerouslySetInnerHTML={{ __html: safeSvg }}
      />
    );
  }

  return null;
}

export default QuestionMedia;
