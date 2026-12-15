import "./App.css";
import React, { useState, useEffect, useCallback, Suspense, lazy } from "react";
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams
} from "react-router-dom";
import { listExams } from "./services/firebaseApi";
import { getUserAssignedSubjects, isTeacherOnlyUser } from "./constants/thpt2018";
import { FeedbackProvider } from "./components/Feedback";
import { Login, Register } from "./components/Auth";
import { AuthProvider, useAuth, getHomeRouteByRole } from "./context/AuthContext";
import { BrandProvider } from "./context/BrandContext";
import { BackgroundImportProvider } from "./context/BackgroundImportContext";
import { BackgroundImportWidget } from "./components/BackgroundImportWidget";
import { ProtectedPortalRoute, PublicAuthRoute } from "./router/ProtectedPortalRoute";

import { StudentLayout } from "./layouts/StudentLayout";
import { TeacherLayout } from "./layouts/TeacherLayout";
import { AdminLayout } from "./layouts/AdminLayout";

function lazyNamed(loader, exportName) {
  return lazy(() => loader().then((mod) => ({ default: mod[exportName] })));
}

const StudentOverview = lazyNamed(() => import("./portals/student/StudentOverview"), "StudentOverview");
const TeacherOverview = lazyNamed(() => import("./portals/teacher/TeacherOverview"), "TeacherOverview");
const AdminOverview = lazyNamed(() => import("./portals/admin/AdminOverview"), "AdminOverview");
const AdminUsersPage = lazyNamed(() => import("./portals/admin/AdminUsersPage"), "AdminUsersPage");
const AdminViolationsPage = lazyNamed(() => import("./portals/admin/AdminViolationsPage"), "AdminViolationsPage");
const AdminSettingsPage = lazyNamed(() => import("./portals/admin/AdminSettingsPage"), "AdminSettingsPage");
const ScoreAnalyticsDashboard = lazyNamed(
  () => import("./portals/shared/ScoreAnalyticsDashboard"),
  "ScoreAnalyticsDashboard"
);

const StudentDashboard = lazyNamed(() => import("./pages/Student"), "StudentDashboard");
const StudentHistory = lazyNamed(() => import("./pages/Student"), "StudentHistory");
const ExamTake = lazyNamed(() => import("./pages/Student"), "ExamTake");

const TeacherPanel = lazyNamed(() => import("./pages/Teacher"), "TeacherPanel");
const QuestionBankManager = lazyNamed(() => import("./pages/Teacher"), "QuestionBankManager");
const ExamManager = lazyNamed(() => import("./pages/Teacher"), "ExamManager");
const ExamStats = lazyNamed(() => import("./pages/Teacher"), "ExamStats");
const ExamQuestionEditor = lazyNamed(() => import("./pages/Teacher"), "ExamQuestionEditor");

const ProfileSettings = lazyNamed(() => import("./pages/Profile"), "ProfileSettings");
import { Landing } from "./pages/Landing";

function RouteLoadingFallback() {
  return (
    <div className="surface-card stack-sm" role="status" aria-busy="true">
      <div className="skeleton-line w-40 h-20" />
      <div className="skeleton-line w-85 h-16" />
      <div className="skeleton-line w-70 h-16" />
      <p className="page-sub">Đang tải phân hệ…</p>
    </div>
  );
}

function RootLanding() {
  const { token, user, roles, loading } = useAuth();
  if (loading) {
    return (
      <main className="auth-shell" role="status" aria-busy="true">
        <div className="surface-card auth-panel stack-sm">
          <div className="skeleton-line w-50 h-20" />
          <div className="skeleton-line w-85 h-16" />
          <p className="page-sub">Đang kiểm tra phiên đăng nhập…</p>
        </div>
      </main>
    );
  }
  if (token && user) return <Navigate to={getHomeRouteByRole(roles)} replace />;
  return <Landing />;
}

function StudentExamTakeRoute() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();

  if (!examId) return <Navigate to="/student/exams" replace />;

  return (
    <ExamTake
      token={token}
      examId={examId}
      me={user}
      onClose={(gotoHistory) => {
        if (gotoHistory === true) {
          navigate("/student/history", { replace: true });
        } else {
          navigate("/student/exams", { replace: true });
        }
      }}
    />
  );
}

function PortalExamStatsRoute({ backTo, readOnly = false }) {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  if (!examId) return <Navigate to={backTo} replace />;
  return (
    <ExamStats
      token={token}
      me={user}
      examId={examId}
      readOnly={readOnly}
      onClose={() => navigate(backTo)}
    />
  );
}

function PortalExamEditRoute({ backTo, readOnly = false }) {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  if (!examId) return <Navigate to={backTo} replace />;
  return (
    <ExamQuestionEditor
      token={token}
      me={user}
      examId={examId}
      readOnly={readOnly}
      onClose={() => navigate(backTo)}
    />
  );
}

function PortalRoutes() {
  const { token, user, refreshProfile } = useAuth();
  const navigate = useNavigate();

  const [exams, setExams] = useState([]);
  const [examsLoading, setExamsLoading] = useState(true);
  const [examsError, setExamsError] = useState("");

  const teacherAllowedSubjects = isTeacherOnlyUser(user)
    ? getUserAssignedSubjects(user)
    : null;
  const teacherSubjectsKey = Array.isArray(teacherAllowedSubjects)
    ? teacherAllowedSubjects.join("|")
    : "ALL";

  const fetchExams = useCallback(async () => {
    setExamsLoading(true);
    setExamsError("");
    try {
      const allowed =
        teacherSubjectsKey === "ALL"
          ? null
          : teacherSubjectsKey
          ? teacherSubjectsKey.split("|")
          : [];
      const list = await listExams({ allowedSubjects: allowed });
      setExams(Array.isArray(list) ? list : []);
    } catch {
      setExamsError("Không thể tải danh sách đề thi. Kiểm tra kết nối mạng và thử lại.");
    } finally {
      setExamsLoading(false);
    }
  }, [teacherSubjectsKey]);

  useEffect(() => {
    if (token && user) {
      fetchExams();
    }
  }, [token, user, fetchExams]);

  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
      {/* 1. CÁC ROUTE XÁC THỰC CÔNG KHAI */}
      <Route
        path="/login"
        element={
          <PublicAuthRoute>
            <Login />
          </PublicAuthRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicAuthRoute>
            <Register />
          </PublicAuthRoute>
        }
      />

      {/* 2. PHÂN KHU HỌC SINH (/student/*) - CHỈ CHO PHÉP ROLE STUDENT */}
      <Route
        path="/student"
        element={
          <ProtectedPortalRoute allowedRole="student">
            <StudentLayout />
          </ProtectedPortalRoute>
        }
      >
        <Route
          index
          element={
            <StudentOverview
              exams={exams}
              examsLoading={examsLoading}
              examsError={examsError}
              onRetryExams={fetchExams}
            />
          }
        />
        <Route
          path="exams"
          element={
            <StudentDashboard
              token={token}
              exams={exams}
              examsLoading={examsLoading}
              examsError={examsError}
              onRetryExams={fetchExams}
              onTakeExam={(id) => navigate(`/student/exams/${id}/take`)}
            />
          }
        />
        <Route path="exams/:examId/take" element={<StudentExamTakeRoute />} />
        <Route
          path="history"
          element={
            <StudentHistory
              token={token}
              exams={exams}
              onTakeExam={(id) => navigate(`/student/exams/${id}/take`)}
            />
          }
        />
        <Route
          path="profile"
          element={
            <ProfileSettings
              token={token}
              user={user}
              onProfileUpdated={refreshProfile}
            />
          }
        />
      </Route>

      {/* 3. PHÂN KHU GIÁO VIÊN (/teacher/*) - CHỈ CHO PHÉP ROLE TEACHER */}
      <Route
        path="/teacher"
        element={
          <ProtectedPortalRoute allowedRole="teacher">
            <TeacherLayout />
          </ProtectedPortalRoute>
        }
      >
        <Route
          index
          element={
            <TeacherOverview
              exams={exams}
              examsLoading={examsLoading}
              examsError={examsError}
              onRetryExams={fetchExams}
            />
          }
        />
        <Route
          path="exams/new"
          element={
            <TeacherPanel
              token={token}
              me={user}
              refresh={() => {
                fetchExams();
                navigate("/teacher/exams");
              }}
            />
          }
        />
        <Route
          path="exams"
          element={
            <ExamManager
              token={token}
              me={user}
              onExamsChanged={fetchExams}
              onOpenStats={(id) => navigate(`/teacher/exams/${id}/stats`)}
              onOpenEdit={(id) => navigate(`/teacher/exams/${id}/edit`)}
            />
          }
        />
        <Route
          path="exams/:examId/stats"
          element={<PortalExamStatsRoute backTo="/teacher/exams" />}
        />
        <Route
          path="exams/:examId/edit"
          element={<PortalExamEditRoute backTo="/teacher/exams" />}
        />
        <Route path="question-bank" element={<QuestionBankManager token={token} me={user} />} />
        <Route
          path="analytics"
          element={<ScoreAnalyticsDashboard exams={exams} portal="teacher" />}
        />
        <Route
          path="profile"
          element={
            <ProfileSettings
              token={token}
              user={user}
              onProfileUpdated={refreshProfile}
            />
          }
        />
      </Route>

      {/* 4. PHÂN KHU QUẢN TRỊ (/admin/*) - CHỈ CHO PHÉP ROLE ADMIN */}
      <Route
        path="/admin"
        element={
          <ProtectedPortalRoute allowedRole="admin">
            <AdminLayout />
          </ProtectedPortalRoute>
        }
      >
        <Route
          index
          element={<AdminOverview exams={exams} examsLoading={examsLoading} />}
        />
        <Route path="users" element={<AdminUsersPage />} />
        <Route
          path="exams"
          element={
            <ExamManager
              token={token}
              me={user}
              readOnly
              onExamsChanged={fetchExams}
              onOpenStats={(id) => navigate(`/admin/exams/${id}/stats`)}
              onOpenView={(id) => navigate(`/admin/exams/${id}/view`)}
            />
          }
        />
        <Route
          path="exams/:examId/stats"
          element={<PortalExamStatsRoute backTo="/admin/exams" readOnly />}
        />
        <Route
          path="exams/:examId/view"
          element={<PortalExamEditRoute backTo="/admin/exams" readOnly />}
        />
        <Route
          path="exams/:examId/edit"
          element={<PortalExamEditRoute backTo="/admin/exams" readOnly />}
        />
        <Route
          path="question-bank"
          element={<QuestionBankManager token={token} me={user} readOnly />}
        />
        <Route
          path="analytics"
          element={<ScoreAnalyticsDashboard exams={exams} portal="admin" />}
        />
        <Route path="violations" element={<AdminViolationsPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
        <Route
          path="profile"
          element={
            <ProfileSettings
              token={token}
              user={user}
              onProfileUpdated={refreshProfile}
            />
          }
        />
      </Route>

      {/* 5. TRANG CHỦ CÔNG KHAI & ĐIỀU HƯỚNG MẶC ĐỊNH */}
      <Route path="/" element={<RootLanding />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}

function App() {
  return (
    <BrandProvider>
      <FeedbackProvider>
        <AuthProvider>
          <BackgroundImportProvider>
            <PortalRoutes />
            <BackgroundImportWidget />
          </BackgroundImportProvider>
        </AuthProvider>
      </FeedbackProvider>
    </BrandProvider>
  );
}

export default App;
