import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { parseExamFile, parseExamFileWithAI } from "../utils/examFileExtractor";
import { revokeQuestionsPreviewUrls } from "../utils/examFigureCropper";
import { formatBatchFileName, runBatchExamImport } from "../utils/multiFileImport";
import { validateTeacherExamSubject } from "../utils/examSubjectDetector";
import { useFeedback } from "../components/Feedback";
import { useAuth } from "./AuthContext";

const INITIAL_BANK_JOB = {
  id: 0,
  status: "idle", // "idle" | "running" | "ready" | "error"
  mode: null, // "ai" | "local" | null
  fileName: "",
  sourceFile: null,
  progress: null,
  questions: [],
  hasComplexMathPdf: false,
  partial: null,
  stats: null,
  suggestedSubject: "",
  error: "",
  scannedPdfFile: null,
  returnPath: "/teacher/question-bank",
  startedAt: null
};

const BackgroundImportContext = createContext(null);

export function BackgroundImportProvider({ children }) {
  const { token } = useAuth();
  const { toast } = useFeedback();
  const location = useLocation();
  const navigate = useNavigate();

  const [bankJob, setBankJob] = useState(INITIAL_BANK_JOB);
  const [previewOpen, setPreviewOpen] = useState(false);

  const jobIdRef = useRef(0);
  const abortControllerRef = useRef(null);
  const cancelModeRef = useRef("keep"); // "keep" | "discard"
  const pathnameRef = useRef(location.pathname);
  const questionsRef = useRef([]);

  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    questionsRef.current = bankJob.questions;
  }, [bankJob.questions]);

  const clearBankJob = useCallback(() => {
    if (abortControllerRef.current) {
      cancelModeRef.current = "discard";
      try {
        abortControllerRef.current.abort();
      } catch {
        // ignore
      }
      abortControllerRef.current = null;
    }
    revokeQuestionsPreviewUrls(questionsRef.current);
    setPreviewOpen(false);
    setBankJob(INITIAL_BANK_JOB);
  }, []);

  // Tự động hủy và dọn dẹp nếu người dùng đăng xuất
  useEffect(() => {
    if (!token) {
      clearBankJob();
    }
  }, [token, clearBankJob]);

  // Thu hồi object URL khi toàn bộ app unmount
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        try {
          abortControllerRef.current.abort();
        } catch {
          // ignore
        }
      }
      revokeQuestionsPreviewUrls(questionsRef.current);
    };
  }, []);

  const startBankImport = useCallback(
    async ({
      file,
      files,
      useAi = false,
      aiOptions = {},
      assignedSubjects = null,
      selectedSubject = "",
      lockedSubject = "",
      returnPath = "/teacher/question-bank"
    }) => {
      const fileList = Array.isArray(files) && files.length > 0 ? files : file ? [file] : [];
      if (fileList.length === 0) return { started: false };
      if (abortControllerRef.current) {
        toast.warning("Đang có một tiến trình quét PDF khác chạy ngầm. Đợi hoàn tất hoặc dừng trước khi quét tệp mới.");
        return { started: false };
      }

      const nextId = ++jobIdRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      cancelModeRef.current = "keep";

      revokeQuestionsPreviewUrls(questionsRef.current);
      setPreviewOpen(false);

      const batchLabel = formatBatchFileName(fileList);
      setBankJob({
        ...INITIAL_BANK_JOB,
        id: nextId,
        status: "running",
        mode: useAi ? "ai" : "local",
        fileName: batchLabel || "Tệp đề thi",
        sourceFile: fileList.length === 1 ? fileList[0] : null,
        progress: useAi
          ? {
              stage: "init",
              percent: 5,
              extractedSoFar: 0,
              message: "Đang khởi tạo trình đọc đề AI…"
            }
          : {
              stage: "local",
              percent: 30,
              extractedSoFar: 0,
              message:
                fileList.length > 1
                  ? `Đang đọc ${fileList.length} tệp Word / PDF…`
                  : "Đang đọc tệp Word / PDF trực tiếp…"
            },
        returnPath,
        startedAt: Date.now()
      });

      try {
        const batch = await runBatchExamImport({
          files: fileList,
          useAi,
          aiOptions,
          parseFile: parseExamFile,
          parseFileWithAI: parseExamFileWithAI,
          validateFile: (curFile, curQs) =>
            validateTeacherExamSubject({
              assignedSubjects,
              selectedSubject: lockedSubject || selectedSubject,
              fileName: curFile.name,
              questions: curQs
            }),
          onProgress: (info) => {
            if (jobIdRef.current !== nextId) return;
            setBankJob((prev) =>
              prev.id === nextId && prev.status === "running"
                ? { ...prev, progress: info }
                : prev
            );
          },
          revokeQuestions: revokeQuestionsPreviewUrls,
          signal: controller.signal,
          getCancelMode: () => cancelModeRef.current
        });

        if (jobIdRef.current !== nextId) {
          revokeQuestionsPreviewUrls(batch.questions || []);
          return { started: true, ignored: true };
        }

        if (batch.discarded) {
          setBankJob(INITIAL_BANK_JOB);
          toast.info("Đã hủy quá trình đọc tệp bằng AI.");
          return { started: true, aborted: true };
        }

        if (batch.scannedPdfFile && batch.questions.length === 0) {
          const msg = batch.failed[0]?.reason || "Tệp PDF này là bản scan ảnh.";
          setBankJob({
            ...INITIAL_BANK_JOB,
            id: nextId,
            status: "idle",
            scannedPdfFile: batch.scannedPdfFile,
            returnPath
          });
          toast.warning(msg);
          return { started: true, scannedPdf: true };
        }

        if (batch.questions.length === 0) {
          const msg =
            batch.failed.length === 1
              ? batch.failed[0].reason
              : batch.failed.length > 1
                ? `Không thể đọc câu hỏi từ ${batch.failed.length} tệp đã chọn. ${batch.failed[0].fileName}: ${batch.failed[0].reason}`
                : "Không tìm thấy câu hỏi đúng cấu trúc trong tệp này. Kiểm tra lại định dạng câu hỏi hoặc thử 'Đọc PDF / Ảnh bằng AI'.";
          const isRejected = batch.failed.some((f) => f.code === "SUBJECT_REJECTED");
          setBankJob({
            ...INITIAL_BANK_JOB,
            id: nextId,
            status: "error",
            mode: useAi ? "ai" : "local",
            fileName: batchLabel,
            returnPath,
            error: msg
          });
          if (isRejected) toast.error(msg);
          else toast.warning(msg);
          return { started: true, empty: true, rejected: isRejected };
        }

        const suggestedSubject = !lockedSubject && batch.suggestedSubject ? batch.suggestedSubject : "";
        const partialNotice = batch.partial
          ? batch.partial
          : batch.failed.length > 0
            ? {
                message: `Đã bỏ qua ${batch.failed.length} tệp lỗi: ${batch.failed
                  .map((f) => `${f.fileName} (${f.reason})`)
                  .join("; ")}`
              }
            : null;

        setBankJob({
          ...INITIAL_BANK_JOB,
          id: nextId,
          status: "ready",
          mode: useAi ? "ai" : "local",
          fileName: batch.fileName || batchLabel,
          sourceFile: batch.sourceFile,
          progress: {
            stage: "done",
            percent: 100,
            extractedSoFar: batch.questions.length,
            message: partialNotice
              ? `Đã hoàn tất và giữ lại ${batch.questions.length} câu hỏi.`
              : `Hoàn tất trích xuất ${batch.questions.length} câu hỏi.`
          },
          questions: batch.questions,
          hasComplexMathPdf: batch.hasComplexMathPdf,
          partial: partialNotice,
          stats: batch.stats,
          suggestedSubject,
          returnPath,
          startedAt: Date.now()
        });

        const isOnBankPage = pathnameRef.current === returnPath;
        if (isOnBankPage) {
          setPreviewOpen(true);
        }

        if (partialNotice) {
          toast.warning(
            isOnBankPage
              ? partialNotice.message
              : `Quét ngầm hoàn tất với cảnh báo (${batch.questions.length} câu đã giữ lại). Bấm "Xem trước & Lưu" ở góc màn hình.`
          );
        } else if (!isOnBankPage) {
          toast.success(
            `Đã quét xong ${batch.questions.length} câu từ "${batch.fileName}". Bấm "Xem trước & Lưu" ở góc màn hình để lưu vào ngân hàng.`
          );
        }

        return {
          started: true,
          count: batch.questions.length,
          partial: partialNotice
        };
      } catch (err) {
        if (jobIdRef.current !== nextId) return { started: true, ignored: true };
        const msg = err?.message || "Không thể đọc tệp đề thi. Kiểm tra lại tệp và thử lại.";
        setBankJob({
          ...INITIAL_BANK_JOB,
          id: nextId,
          status: "error",
          mode: useAi ? "ai" : "local",
          fileName: batchLabel,
          returnPath,
          error: msg
        });
        toast.error(msg);
        return { started: true, error: msg };
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [toast]
  );

  const cancelBankImport = useCallback(({ keepPartial = true } = {}) => {
    if (!abortControllerRef.current) return;
    cancelModeRef.current = keepPartial ? "keep" : "discard";
    setBankJob((prev) =>
      prev.status === "running"
        ? {
            ...prev,
            progress: {
              ...(prev.progress || {}),
              message: keepPartial
                ? "Đang dừng và gom các câu đã đọc…"
                : "Đang hủy tiến trình quét…"
            }
          }
        : prev
    );
    try {
      abortControllerRef.current.abort();
    } catch {
      // ignore
    }
  }, []);

  const updateBankJobQuestions = useCallback((updater) => {
    setBankJob((prev) => {
      const nextQuestions =
        typeof updater === "function" ? updater(prev.questions) : updater;
      return {
        ...prev,
        questions: Array.isArray(nextQuestions) ? nextQuestions : []
      };
    });
  }, []);

  const openBankPreview = useCallback(() => {
    setPreviewOpen(true);
    if (bankJob.returnPath && pathnameRef.current !== bankJob.returnPath) {
      navigate(bankJob.returnPath);
    }
  }, [bankJob.returnPath, navigate]);

  const clearScannedPdfFile = useCallback(() => {
    setBankJob((prev) => (prev.scannedPdfFile ? { ...prev, scannedPdfFile: null } : prev));
  }, []);

  const value = useMemo(
    () => ({
      bankJob,
      previewOpen,
      setPreviewOpen,
      startBankImport,
      cancelBankImport,
      clearBankJob,
      updateBankJobQuestions,
      openBankPreview,
      clearScannedPdfFile
    }),
    [
      bankJob,
      previewOpen,
      startBankImport,
      cancelBankImport,
      clearBankJob,
      updateBankJobQuestions,
      openBankPreview,
      clearScannedPdfFile
    ]
  );

  return (
    <BackgroundImportContext.Provider value={value}>
      {children}
    </BackgroundImportContext.Provider>
  );
}

export function useBackgroundImport() {
  const ctx = useContext(BackgroundImportContext);
  if (!ctx) {
    throw new Error("useBackgroundImport must be used within BackgroundImportProvider");
  }
  return ctx;
}
