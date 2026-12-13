import React, { useState } from "react";
import * as XLSX from "xlsx";
import { useBrand } from "../../context/BrandContext";
import { bulkImportUsersViaApi } from "../../services/firebaseApi";
import { normalizeBulkImportRows } from "../../../api/_bulkAndScoreboardLogic.js";
import { DownloadIcon, UploadIcon, XIcon, CheckCircleIcon } from "../../components/Icons";

const BATCH_SIZE = 60;

function sanitizeSheetName(raw, fallback = "Khac") {
  const cleaned = String(raw || "")
    .replace(/[\\/*?:[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

export function BulkUserImportModal({ existingUsernames = [], onClose, onCompleted }) {
  const { brand } = useBrand();
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");
  const [parsed, setParsed] = useState(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const [result, setResult] = useState(null);

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        Ho_va_Ten: "Nguyễn Văn An",
        Lop_hoac_To: "12A1",
        Ma_tai_khoan: "hs12a1_01",
        Mat_khau: "",
        Vai_tro: "hoc_sinh",
        Bo_mon_giang_day: "",
        Email_tuy_chon: ""
      },
      {
        Ho_va_Ten: "Trần Thị Bình",
        Lop_hoac_To: "12A1",
        Ma_tai_khoan: "hs12a1_02",
        Mat_khau: "AnBinh26",
        Vai_tro: "hoc_sinh",
        Bo_mon_giang_day: "",
        Email_tuy_chon: ""
      },
      {
        Ho_va_Ten: "Lê Minh Cường",
        Lop_hoac_To: "Tổ Toán - Tin",
        Ma_tai_khoan: "gv_cuongtoan",
        Mat_khau: "",
        Vai_tro: "giao_vien",
        Bo_mon_giang_day: "Toán",
        Email_tuy_chon: "cuong.le@thpt.edu.vn"
      }
    ];

    const ws = XLSX.utils.json_to_sheet(sampleRows);
    ws["!cols"] = [
      { wch: 24 },
      { wch: 16 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
      { wch: 22 },
      { wch: 24 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "DanhSachTaiKhoan");
    XLSX.writeFile(wb, "Mau_Nhap_Tai_Khoan_THPT.xlsx");
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError("");
    setResult(null);
    setFileName(file.name);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setParsed(null);
        setParseError(
          "Không đọc được danh sách từ tệp này. Tải tệp Excel mẫu, điền tối thiểu cột Họ và tên cùng Mã tài khoản rồi chọn lại."
        );
        return;
      }

      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: "" });
      const analyzed = normalizeBulkImportRows(rawRows, existingUsernames);

      if (analyzed.rows.length === 0) {
        setParsed(null);
        setParseError(
          "Không đọc được danh sách từ tệp này. Tải tệp Excel mẫu, điền tối thiểu cột Họ và tên cùng Mã tài khoản rồi chọn lại."
        );
        return;
      }

      const hasAnyRecognizedKey = analyzed.rows.some((r) => r.full_name || r.username);
      if (!hasAnyRecognizedKey) {
        setParsed(null);
        setParseError(
          "Không đọc được danh sách từ tệp này. Tải tệp Excel mẫu, điền tối thiểu cột Họ và tên cùng Mã tài khoản rồi chọn lại."
        );
        return;
      }

      setParsed(analyzed);
    } catch {
      setParsed(null);
      setParseError(
        "Không đọc được danh sách từ tệp này. Tải tệp Excel mẫu, điền tối thiểu cột Họ và tên cùng Mã tài khoản rồi chọn lại."
      );
    } finally {
      e.target.value = "";
    }
  };

  const handleStartImport = async () => {
    if (!parsed || parsed.validRows.length === 0 || importing) return;

    const toCreate = parsed.validRows;
    setImporting(true);
    setParseError("");
    setProgress({ processed: 0, total: toCreate.length });

    const allCreated = [];
    const allSkipped = parsed.invalidRows.map((r) => ({
      username: r.username,
      full_name: r.full_name,
      class_name: r.class_name,
      reason: r.errors.join("; ")
    }));

    try {
      for (let i = 0; i < toCreate.length; i += BATCH_SIZE) {
        const chunk = toCreate.slice(i, i + BATCH_SIZE).map((r) => ({
          full_name: r.full_name,
          class_name: r.class_name,
          username: r.username,
          password: r.password,
          role: r.role,
          assigned_subjects: r.assigned_subjects || [],
          email: r.email
        }));
        const resp = await bulkImportUsersViaApi(chunk);
        if (Array.isArray(resp.created)) allCreated.push(...resp.created);
        if (Array.isArray(resp.skipped)) allSkipped.push(...resp.skipped);
        setProgress({
          processed: Math.min(toCreate.length, i + chunk.length),
          total: toCreate.length
        });
      }

      setResult({
        created: allCreated,
        skipped: allSkipped
      });
      if (onCompleted) onCompleted(allCreated.length);
    } catch (err) {
      setParseError(
        err?.message || "Quá trình cấp tài khoản bị gián đoạn. Kiểm tra kết nối và thử lại."
      );
      if (allCreated.length > 0) {
        setResult({ created: allCreated, skipped: allSkipped });
        if (onCompleted) onCompleted(allCreated.length);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadAccountSlips = () => {
    if (!result || result.created.length === 0) return;

    const wb = XLSX.utils.book_new();
    const groups = new Map();

    for (const acc of result.created) {
      const sheetKey =
        acc.role === "teacher"
          ? "Giao_Vien"
          : sanitizeSheetName(acc.class_name, "Chua_Xep_Lop");
      if (!groups.has(sheetKey)) groups.set(sheetKey, []);
      groups.get(sheetKey).push(acc);
    }

    const sortedSheetNames = Array.from(groups.keys()).sort((a, b) => {
      if (a === "Giao_Vien") return 1;
      if (b === "Giao_Vien") return -1;
      return a.localeCompare(b, "vi");
    });

    const usedNames = new Set();
    for (const rawName of sortedSheetNames) {
      let sheetName = sanitizeSheetName(rawName, "DanhSach");
      let suffix = 2;
      while (usedNames.has(sheetName)) {
        sheetName = `${sheetName.slice(0, 28)}_${suffix++}`;
      }
      usedNames.add(sheetName);

      const list = groups.get(rawName) || [];
      const aoa = [
        [brand?.schoolName || "TRƯỜNG THPT"],
        [`PHIẾU TÀI KHOẢN ĐĂNG NHẬP — ${rawName === "Giao_Vien" ? "GIÁO VIÊN" : `LỚP ${rawName}`}`],
        [],
        ["STT", "Họ và tên", "Lớp / Tổ", "Mã tài khoản", "Mật khẩu khởi tạo"]
      ];

      list.forEach((u, idx) => {
        aoa.push([
          idx + 1,
          u.full_name || "",
          u.class_name || "",
          u.username || "",
          u.password || ""
        ]);
      });

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 6 }, { wch: 26 }, { wch: 16 }, { wch: 20 }, { wch: 18 }];
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    }

    XLSX.writeFile(wb, "Phieu_Tai_Khoan_Theo_Lop.xlsx");
  };

  const previewRows = parsed
    ? [...parsed.invalidRows, ...parsed.validRows].slice(0, 50)
    : [];
  const pct =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <div>
            <h2 id="bulk-import-title">Nhập danh sách tài khoản từ Excel</h2>
            <p className="page-sub">
              Cấp hàng loạt 500 – 2.000 tài khoản Học sinh và Giáo viên, tự chuẩn hóa mã lớp và xuất phiếu tài khoản theo từng lớp.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            aria-label="Đóng hộp thoại nhập Excel"
            disabled={importing}
            onClick={onClose}
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="modal-scroll stack-md">
          <div className="well row-wrap" style={{ justifyContent: "space-between" }}>
            <div className="stack-sm">
              <strong>Bước 1: Chuẩn bị tệp danh sách</strong>
              <span className="page-sub">
                Để trống cột Mật khẩu nếu muốn hệ thống tự sinh mật khẩu khởi tạo 6 ký tự dễ đọc.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={importing}
              onClick={handleDownloadTemplate}
            >
              <DownloadIcon size={15} />
              <span>Tải tệp Excel mẫu</span>
            </button>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="bulk-excel-file-input">
              Bước 2: Chọn tệp Excel (.xlsx, .xls, .csv)
            </label>
            <div className="row-wrap">
              <label className="btn btn-secondary" htmlFor="bulk-excel-file-input">
                <UploadIcon size={16} />
                <span>{fileName ? "Chọn tệp khác" : "Chọn tệp Excel"}</span>
              </label>
              <input
                id="bulk-excel-file-input"
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={importing}
                onChange={handleFileChange}
                style={{ display: "none" }}
              />
              {fileName ? <span className="page-sub">{fileName}</span> : null}
            </div>
          </div>

          {parseError ? (
            <div className="field-error" role="alert">
              {parseError}
            </div>
          ) : null}

          {importing ? (
            <div className="well stack-sm" role="status" aria-live="polite">
              <div className="auth-row">
                <strong>
                  Đang cấp tài khoản: {progress.processed}/{progress.total}…
                </strong>
                <span className="tag num">{pct}%</span>
              </div>
              <div className="exam-progress-track" aria-hidden="true">
                <div
                  className="exam-progress-fill"
                  style={{ transform: `scaleX(${progress.total > 0 ? progress.processed / progress.total : 0})` }}
                />
              </div>
            </div>
          ) : null}

          {result ? (
            <div className="surface-card stack-md" role="status">
              <div className="row-wrap">
                <CheckCircleIcon size={18} />
                <strong>Kết quả cấp tài khoản</strong>
              </div>
              <p className="page-sub">
                {result.skipped.length > 0
                  ? `Đã cấp ${result.created.length} tài khoản mới; bỏ qua ${result.skipped.length} dòng bị trùng mã hoặc thiếu thông tin. Tải phiếu tài khoản bên dưới để gửi cho giáo viên chủ nhiệm.`
                  : `Đã cấp ${result.created.length} tài khoản mới. Tải phiếu tài khoản bên dưới để gửi cho giáo viên chủ nhiệm.`}
              </p>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={result.created.length === 0}
                  onClick={handleDownloadAccountSlips}
                >
                  <DownloadIcon size={16} />
                  <span>Tải phiếu tài khoản (.xlsx)</span>
                </button>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Đóng
                </button>
              </div>
              {result.skipped.length > 0 ? (
                <div className="table-wrapper" style={{ maxHeight: "220px", overflowY: "auto" }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Mã tài khoản</th>
                        <th>Họ và tên</th>
                        <th>Lý do bỏ qua</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.skipped.slice(0, 50).map((s, idx) => (
                        <tr key={`${s.username}_${idx}`}>
                          <td>{s.username || "—"}</td>
                          <td>{s.full_name || "—"}</td>
                          <td className="field-error">{s.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}

          {parsed && !result ? (
            <div className="stack-md">
              <div className="row-wrap">
                <span className="tag num">Tổng dòng đọc được: {parsed.rows.length}</span>
                <span className="tag tag-success num">Hợp lệ: {parsed.validRows.length}</span>
                {parsed.invalidRows.length > 0 ? (
                  <span className="tag tag-danger num">
                    Bị lỗi / trùng: {parsed.invalidRows.length}
                  </span>
                ) : null}
              </div>

              <div className="table-wrapper" style={{ maxHeight: "280px", overflowY: "auto" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Dòng</th>
                      <th>Họ và tên</th>
                      <th>Lớp / Tổ</th>
                      <th>Mã tài khoản</th>
                      <th>Mật khẩu khởi tạo</th>
                      <th>Vai trò</th>
                      <th>Bộ môn giảng dạy</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="cell-num">{row.rowNumber}</td>
                        <td>{row.full_name || "—"}</td>
                        <td>{row.class_name || "—"}</td>
                        <td>
                          <code className="code-chip">{row.username || "—"}</code>
                        </td>
                        <td className="cell-num">{row.password}</td>
                        <td>{row.role === "teacher" ? "Giáo viên" : "Học sinh"}</td>
                        <td>
                          {row.role === "teacher" ? (
                            row.assigned_subjects?.length > 0 ? (
                              <div className="row-wrap">
                                {row.assigned_subjects.map((sub) => (
                                  <span key={sub} className="tag">
                                    {sub}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="tag tag-warning">Chưa gán môn</span>
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {row.valid ? (
                            <span className="tag tag-success">Sẵn sàng</span>
                          ) : (
                            <span className="tag tag-danger">{row.errors.join("; ")}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.rows.length > 50 ? (
                <span className="page-sub">
                  Đang hiển thị 50 dòng đầu tiên (ưu tiên các dòng cần kiểm tra).
                </span>
              ) : null}

              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={importing}
                  onClick={onClose}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={importing || parsed.validRows.length === 0}
                  onClick={handleStartImport}
                >
                  <UploadIcon size={16} />
                  <span>Bắt đầu cấp {parsed.validRows.length} tài khoản</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
