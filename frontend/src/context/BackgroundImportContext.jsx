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
      useAi = false,
      aiOptions = {},
      assignedSubjects = null,
      selectedSubject = "",
      lockedSubject = "",
      returnPath = "/teacher/question-bank"
    }) => {
      if (!file) return { started: false };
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

      setBankJob({
        ...INITIAL_BANK_JOB,
        id: nextId,
        status: "running",
        mode: useAi ? "ai" : "local",
        fileName: file.name || "Tệp đề thi",
        sourceFile: file,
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
              message: "Đang đọc tệp Word / PDF trực tiếp…"
            },
        returnPath,
        startedAt: Date.now()
      });

      try {
        const result = useAi
          ? await parseExamFileWithAI(file, {
              ...aiOptions,
              signal: controller.signal,
              onProgress: (info) => {
                if (jobIdRef.current !== nextId) return;
                setBankJob((prev) =>
                  prev.id === nextId && prev.status === "running"
                    ? { ...prev, progress: info }
                    : prev
                );
              }
            })
          : await parseExamFile(file);

        if (jobIdRef.current !== nextId) {
          revokeQuestionsPreviewUrls(result?.questions || []);
          return { started: true, ignored: true };
        }

        if (cancelModeRef.current === "discard") {
          revokeQuestionsPreviewUrls(result?.questions || []);
          setBankJob(INITIAL_BANK_JOB);
          return { started: true, discarded: true };
        }

        if (!result?.questions || result.questions.length === 0) {
          setBankJob((prev) =>
            prev.id === nextId
              ? {
                  ...INITIAL_BANK_JOB,
                  id: nextId,
                  status: "error",
                  mode: prev.mode,
                  fileName: prev.fileName,
                  returnPath,
                  error:
                    "Không tìm thấy câu hỏi đúng cấu trúc trong tệp này. Kiểm tra lại định dạng câu hỏi hoặc thử 'Đọc PDF / Ảnh bằng AI'."
                }
              : prev
          );
          toast.warning(
            "Không tìm thấy câu hỏi đúng cấu trúc trong tệp này. Kiểm tra lại định dạng câu hỏi hoặc thử 'Đọc PDF / Ảnh bằng AI'."
          );
          return { started: true, empty: true };
        }

        const bankSubjectCheck = validateTeacherExamSubject({
          assignedSubjects,
          selectedSubject: lockedSubject || selectedSubject,
          fileName: file.name,
          questions: result.questions
        });

        if (!bankSubjectCheck.allowed) {
          revokeQuestionsPreviewUrls(result.questions);
          setBankJob({
            ...INITIAL_BANK_JOB,
            id: nextId,
            status: "error",
            mode: useAi ? "ai" : "local",
            fileName: file.name,
            returnPath,
            error: bankSubjectCheck.reason
          });
          toast.error(bankSubjectCheck.reason);
          return { started: true, rejected: true };
        }

        const suggestedSubject =
          !lockedSubject && bankSubjectCheck.suggestedSubject
            ? bankSubjectCheck.suggestedSubject
            : "";

        setBankJob({
          ...INITIAL_BANK_JOB,
          id: nextId,
          status: "ready",
          mode: useAi ? "ai" : "local",
          fileName: result.fileName || file.name,
          sourceFile: file,
          progress: {
            stage: "done",
            percent: 100,
            extractedSoFar: result.questions.length,
            message: result.partial
              ? `Đã dừng giữa chừng và giữ lại ${result.questions.length} câu hỏi.`
              : `Hoàn tất trích xuất ${result.questions.length} câu hỏi.`
          },
          questions: result.questions,
          hasComplexMathPdf: !useAi && Boolean(result.pdfMeta?.hasComplexMathType),
          partial: result.partial || null,
          stats: result.stats || null,
          suggestedSubject,
          returnPath,
          startedAt: Date.now()
        });

        const isOnBankPage = pathnameRef.current === returnPath;
        if (isOnBankPage) {
          setPreviewOpen(true);
        }

        if (result.partial) {
          toast.warning(
            isOnBankPage
              ? result.partial.message
              : `Quét ngầm dừng giữa chừng (${result.questions.length} câu đã giữ lại). Bấm "Xem trước & Lưu" ở góc màn hình.`
          );
        } else if (!isOnBankPage) {
          toast.success(
            `Đã quét xong ${result.questions.length} câu từ "${file.name}". Bấm "Xem trước & Lưu" ở góc màn hình để lưu vào ngân hàng.`
          );
        }

        return { started: true, count: result.questions.length, partial: result.partial || null };
      } catch (err) {
        if (jobIdRef.current !== nextId) return { started: true, ignored: true };

        if (err?.name === "AbortError" || err?.code === "IMPORT_ABORTED") {
          setBankJob(INITIAL_BANK_JOB);
          toast.info("Đã hủy quá trình đọc tệp bằng AI.");
          return { started: true, aborted: true };
        }

        if (!useAi && err?.code === "PDF_SCANNED_IMAGE") {
          setBankJob({
            ...INITIAL_BANK_JOB,
            id: nextId,
            status: "idle",
            scannedPdfFile: file,
            returnPath
          });
          toast.warning(err.message);
          return { started: true, scannedPdf: true };
        }

        const msg = err?.message || "Không thể đọc tệp đề thi. Kiểm tra lại tệp và thử lại.";
        setBankJob({
          ...INITIAL_BANK_JOB,
          id: nextId,
          status: "error",
          mode: useAi ? "ai" : "local",
          fileName: file.name,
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
