import React, { useState, useEffect } from "react";
import axios from "axios";
import { API } from "../../config";
import { useAuth } from "../../context/AuthContext";
import {
  RefreshCwIcon,
  DownloadIcon,
  SearchIcon,
  ShieldIcon,
  EyeIcon,
  XIcon
} from "../../components/Icons";
import {
  useFeedback,
  EmptyState,
  ErrorState,
  TableSkeleton
} from "../../components/Feedback";
import { VIOLATION_LABELS } from "../../hooks/useExamProctor";

export function AdminViolationsPage() {
  const { token } = useAuth();
  const [violationRows, setViolationRows] = useState([]);
  const [usersById, setUsersById] = useState({});
  const [examsList, setExamsList] = useState([]);
  const [examsMap, setExamsMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [examFilter, setExamFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedLog, setSelectedLog] = useState(null);
  const { toast } = useFeedback();

  const loadData = () => {
    setLoading(true);
    setError("");
    Promise.all([
      axios.get(`${API}/submissions/admin/violations`, {
        headers: { Authorization: "Bearer " + token }
      }),
      axios.get(`${API}/exams`, {
        headers: { Authorization: "Bearer " + token }
      }),
      axios
        .get(`${API}/auth/users`, {
          headers: { Authorization: "Bearer " + token }
        })
        .catch(() => ({ data: [] }))
    ])
      .then(([vRes, eRes, uRes]) => {
        setViolationRows(Array.isArray(vRes.data) ? vRes.data : []);
        const exArr = Array.isArray(eRes.data) ? eRes.data : [];
        setExamsList(exArr);
        const eMap = {};
        exArr.forEach((e) => {
          eMap[e.id] = e;
        });
        setExamsMap(eMap);

        const uMap = {};
        if (Array.isArray(uRes.data)) {
          uRes.data.forEach((u) => {
            uMap[u.id] = u;
          });
        }
        setUsersById(uMap);
      })
      .catch(() => setError("Không thể tải nhật ký vi phạm chống gian lận."))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [token]);

  const filteredViolations = violationRows.filter((row) => {
    if (examFilter !== "all" && row.exam_id !== examFilter) return false;
    const kw = search.trim().toLowerCase();
    if (!kw) return true;
    const u = usersById[row.user_id] || {};
    const ex = examsMap[row.exam_id] || {};
    return (
      (u.full_name && u.full_name.toLowerCase().includes(kw)) ||
      (u.username && u.username.toLowerCase().includes(kw)) ||
      (u.class_name && u.class_name.toLowerCase().includes(kw)) ||
      (ex.title && ex.title.toLowerCase().includes(kw))
    );
  });

  const exportCsv = () => {
    if (filteredViolations.length === 0) {
      toast.warning("Chưa có dữ liệu vi phạm để xuất báo cáo.");
      return;
    }
    const rows = [
      ["hoc_sinh", "lop", "tai_khoan", "de_thi", "so_lan_vi_pham", "trang_thai", "thoi_diem_nop"]
    ];
    filteredViolations.forEach((row) => {
      const u = usersById[row.user_id] || {};
      const ex = examsMap[row.exam_id] || {};
      rows.push([
        u.full_name || row.user_id,
        u.class_name || "",
        u.username || "",
        ex.title || row.exam_id,
        row.violation_count || 0,
        row.auto_submitted_reason === "violation_limit" ? "Tự động thu bài" : "Hoàn thành",
        new Date(row.created_at).toLocaleString("vi-VN")
      ]);
    });
    const csv = rows
      .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "nhat_ky_vi_pham_thi_thpt.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const autoSubmittedCount = violationRows.filter(
    (r) => r.auto_submitted_reason === "violation_limit"
  ).length;
  const totalViolationEvents = violationRows.reduce(
    (sum, r) => sum + (Number(r.violation_count) || 0),
    0
  );

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div className="page-head-copy">
          <h1>Nhật ký giám sát & vi phạm thi</h1>
          <p className="page-sub">
            Theo dõi chi tiết số lần, loại hành vi và thời điểm vi phạm chống gian lận từ mọi phòng thi của Học sinh.
          </p>
        </div>

        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={loadData}>
            <RefreshCwIcon size={16} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={exportCsv}
            disabled={filteredViolations.length === 0}
          >
            <DownloadIcon size={16} />
            <span>Xuất CSV</span>
          </button>
        </div>
      </div>

      <section aria-label="Thống kê vi phạm chống gian lận" className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Bài thi có vi phạm</span>
          <strong className="stat-value">{loading ? "…" : violationRows.length}</strong>
          <span className="stat-note">Lượt làm bài bị ghi nhận</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Tự động thu bài</span>
          <strong className="stat-value">{loading ? "…" : autoSubmittedCount}</strong>
          <span className="stat-note">Vượt giới hạn cảnh báo</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Tổng số cảnh báo</span>
          <strong className="stat-value">{loading ? "…" : totalViolationEvents}</strong>
          <span className="stat-note">Hành vi bất thường</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Đề bật giám sát</span>
          <strong className="stat-value">
            {examsList.filter((e) => e.anti_cheat_enabled).length}
          </strong>
          <span className="stat-note">Trên tổng {examsList.length} đề</span>
        </div>
      </section>

      <div className="filter-bar">
        <div className="field-control filter-bar-search">
          <span className="field-leading-icon">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            aria-label="Tìm học sinh hoặc tên đề thi"
            className="field-input has-leading-icon has-trailing-btn"
            placeholder="Tìm học sinh, lớp hoặc tên đề thi…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              className="btn-icon field-trailing-btn"
              onClick={() => setSearch("")}
              aria-label="Xóa từ khóa"
            >
              <XIcon size={16} />
            </button>
          ) : null}
        </div>

        <select
          aria-label="Lọc theo đề thi"
          className="field-select"
          style={{ width: "auto", maxWidth: "320px" }}
          value={examFilter}
          onChange={(e) => setExamFilter(e.target.value)}
        >
          <option value="all">Tất cả đề thi</option>
          {examsList.map((ex) => (
            <option key={ex.id} value={ex.id}>
              {ex.title}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : filteredViolations.length === 0 ? (
        <EmptyState
          icon={<ShieldIcon size={24} />}
          title="Chưa ghi nhận vi phạm nào"
          description="Khi học sinh vi phạm quy chế trên các đề có bật chế độ chống gian lận, lịch sử chi tiết sẽ hiển thị tại đây."
        />
      ) : (
        <div className="surface-card table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Học sinh</th>
                <th>Đề thi</th>
                <th className="cell-center">Số lần vi phạm</th>
                <th className="cell-center">Trạng thái thu bài</th>
                <th className="cell-end">Thời điểm nộp</th>
                <th className="cell-end">Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {filteredViolations.map((row) => {
                const u = usersById[row.user_id] || {};
                const ex = examsMap[row.exam_id] || {};
                const isForced = row.auto_submitted_reason === "violation_limit";
                return (
                  <tr key={row.id}>
                    <td>
                      <strong>{u.full_name || `Học sinh ${String(row.user_id).slice(0, 6)}`}</strong>
                      <div className="page-sub">
                        {u.username ? `${u.username}` : ""}
                        {u.class_name ? `, Lớp ${u.class_name}` : ""}
                      </div>
                    </td>
                    <td>
                      <strong>{ex.title || `Đề ${String(row.exam_id).slice(0, 8)}`}</strong>
                    </td>
                    <td className="cell-center">
                      <span className={`tag num ${isForced ? "tag-danger" : "tag-warning"}`}>
                        {row.violation_count} lần
                      </span>
                    </td>
                    <td className="cell-center">
                      {isForced ? (
                        <span className="tag tag-danger">Tự động thu bài</span>
                      ) : (
                        <span className="tag">Đã nộp bình thường</span>
                      )}
                    </td>
                    <td className="cell-end cell-num">
                      {new Date(row.created_at).toLocaleString("vi-VN")}
                    </td>
                    <td className="cell-end">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSelectedLog({ row, user: u, exam: ex })}
                      >
                        <EyeIcon size={14} />
                        <span>Xem lịch sử</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedLog ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="viol-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedLog(null);
          }}
        >
          <div className="modal-panel">
            <div className="modal-head">
              <div>
                <h2 id="viol-detail-title">Chi tiết nhật ký vi phạm</h2>
                <p className="page-sub">
                  {selectedLog.user.full_name || selectedLog.row.user_id},{" "}
                  {selectedLog.exam.title || selectedLog.row.exam_id}
                </p>
              </div>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setSelectedLog(null)}
                aria-label="Đóng chi tiết vi phạm"
              >
                <XIcon size={18} />
              </button>
            </div>
            <div className="modal-scroll">
              <div className="row-wrap">
                <span className="tag tag-warning num">
                  Tổng vi phạm: {selectedLog.row.violation_count} lần
                </span>
                {selectedLog.row.auto_submitted_reason === "violation_limit" ? (
                  <span className="tag tag-danger">Trạng thái: Tự động thu bài do vượt giới hạn</span>
                ) : null}
              </div>
              {Array.isArray(selectedLog.row.violations) && selectedLog.row.violations.length > 0 ? (
                <div className="table-wrapper">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th className="cell-center">Lần</th>
                        <th>Loại hành vi</th>
                        <th>Mô tả chi tiết</th>
                        <th className="cell-end">Thời điểm</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedLog.row.violations.map((v, idx) => (
                        <tr key={`${v.timestamp}-${idx}`}>
                          <td className="cell-center cell-num">{idx + 1}</td>
                          <td>
                            <strong>{v.label || VIOLATION_LABELS[v.type] || v.type}</strong>
                          </td>
                          <td>{v.detail || "—"}</td>
                          <td className="cell-end cell-num">
                            {new Date(v.timestamp).toLocaleString("vi-VN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="page-sub">Không có bản ghi chi tiết từng lần cho lượt thi này.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
