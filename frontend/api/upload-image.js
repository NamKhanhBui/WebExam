import { put } from "@vercel/blob";
import { ApiAuthError, verifyAuthUser, requireRole } from "./_firebaseAdmin.js";
import { verifyImageMagicBytes } from "./_mediaSecurityLogic.js";

const ALLOWED_FOLDERS = new Set(["exam-images", "bank-images", "brand-assets"]);

const MIME_TO_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg"
};

const MAX_IMAGE_BYTES = 3.2 * 1024 * 1024;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function sanitizeSegment(raw, fallback = "img") {
  const cleaned = String(raw || "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Phương thức không được hỗ trợ." });
  }

  try {
    const authUser = await verifyAuthUser(req);
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    const folder = String(body.folder || "exam-images").trim();
    if (!ALLOWED_FOLDERS.has(folder)) {
      return res.status(400).json({ error: "Thư mục lưu trữ ảnh không hợp lệ." });
    }

    if (folder === "brand-assets") {
      requireRole(authUser, ["admin"]);
    } else {
      requireRole(
        authUser,
        ["teacher"],
        "Chỉ tài khoản Giáo viên mới có quyền tải hình ảnh minh họa cho đề thi và ngân hàng câu hỏi. Quản trị viên chỉ có quyền xem."
      );
    }

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return res.status(503).json({
        error: "Kho lưu trữ ảnh chưa được kết nối trên máy chủ."
      });
    }

    const contentType = String(body.contentType || "").trim().toLowerCase();
    const ext = MIME_TO_EXT[contentType];
    if (!ext) {
      return res.status(400).json({
        error: "Định dạng ảnh chưa hỗ trợ. Chọn tệp PNG, JPG, WEBP, GIF hoặc SVG."
      });
    }
    if (contentType === "image/svg+xml" && folder !== "brand-assets") {
      return res.status(400).json({
        error: "Ảnh câu hỏi chỉ chấp nhận định dạng PNG, JPG, WEBP hoặc GIF để đảm bảo an toàn."
      });
    }

    const rawBase64 = String(body.dataBase64 || "").trim();
    if (!rawBase64) {
      return res.status(400).json({ error: "Thiếu dữ liệu ảnh cần tải lên." });
    }

    // Cho phép gửi kèm hoặc không kèm tiền tố data:image/...;base64,
    const base64Body = rawBase64.includes(",") ? rawBase64.split(",").pop() : rawBase64;
    let buffer = Buffer.from(base64Body, "base64");
    const maxBytes = folder === "brand-assets" ? MAX_LOGO_BYTES : MAX_IMAGE_BYTES;

    if (!buffer.length) {
      return res.status(400).json({ error: "Dữ liệu ảnh trống hoặc không hợp lệ." });
    }
    if (buffer.length > maxBytes) {
      const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
      return res.status(413).json({
        error: `Ảnh vượt quá giới hạn ${maxMb} MB. Nén nhỏ ảnh trước khi tải lên.`
      });
    }

    const magicCheck = verifyImageMagicBytes(buffer, contentType);
    if (!magicCheck.ok) {
      return res.status(400).json({
        error:
          contentType === "image/svg+xml"
            ? "Tệp SVG chứa thẻ hoặc mã kịch bản không an toàn nên đã bị từ chối."
            : "Nội dung tệp không khớp định dạng ảnh đã khai báo."
      });
    }
    if (contentType === "image/svg+xml" && magicCheck.sanitizedSvg) {
      buffer = Buffer.from(magicCheck.sanitizedSvg, "utf8");
    }

    const subPrefix = body.subPrefix ? sanitizeSegment(body.subPrefix, "") : "";
    const baseName = sanitizeSegment(body.filename || `${authUser.uid}_${Date.now()}`, "image").replace(
      /\.(png|jpe?g|webp|gif|svg)$/i,
      ""
    );
    const pathname = subPrefix
      ? `${folder}/${subPrefix}/${baseName}.${ext}`
      : `${folder}/${baseName}.${ext}`;

    const blob = await put(pathname, buffer, {
      access: "public",
      contentType,
      addRandomSuffix: true
    });

    return res.status(200).json({
      url: blob.url,
      pathname: blob.pathname
    });
  } catch (err) {
    if (err instanceof ApiAuthError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error("[upload-image] error:", err);
    return res.status(500).json({
      error: "Không tải được ảnh lên máy chủ lưu trữ. Thử lại sau ít phút."
    });
  }
}
