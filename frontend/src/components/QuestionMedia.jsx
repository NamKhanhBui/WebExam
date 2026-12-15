import React from "react";
import { sanitizeSvgMarkup, isSafeImageUrl } from "../../api/_mediaSecurityLogic.js";

// Chỉ hiển thị imageUrl hoặc svgCode đã khử độc; tuyệt đối không bao giờ hiển thị imageNote cho học sinh
export function QuestionMedia({
  question,
  alt = "Hình minh họa câu hỏi",
  allowLocalPreview = false
}) {
  if (!question) return null;
  const imgUrl = question.imageUrl || question.image_url || "";
  const isLocalBlobPreview =
    allowLocalPreview && typeof imgUrl === "string" && imgUrl.startsWith("blob:");
  if (imgUrl && (isSafeImageUrl(imgUrl) || isLocalBlobPreview)) {
    return (
      <figure className="question-figure">
        <img src={imgUrl} alt={alt} decoding="async" />
      </figure>
    );
  }

  const safeSvg = sanitizeSvgMarkup(question.svgCode || question.svg_code || "");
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
