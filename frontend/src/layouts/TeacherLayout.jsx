import React from "react";
import { PortalShell } from "./PortalShell";
import {
  BookOpenIcon,
  HomeIcon,
  PlusCircleIcon,
  FolderIcon,
  DatabaseIcon,
  BarChartIcon,
  UserIcon
} from "../components/Icons";

const TEACHER_NAV = [
  { to: "/teacher", end: true, label: "Tổng quan bộ môn", icon: HomeIcon },
  {
    to: "/teacher/exams/new",
    end: true,
    label: "Ra đề chuẩn 2018",
    icon: PlusCircleIcon
  },
  {
    to: "/teacher/exams",
    label: "Kho đề & bảng điểm",
    icon: FolderIcon,
    isActiveMatch: (p) =>
      p === "/teacher/exams" ||
      (p.startsWith("/teacher/exams/") && p !== "/teacher/exams/new")
  },
  { to: "/teacher/question-bank", label: "Ngân hàng câu hỏi", icon: DatabaseIcon },
  { to: "/teacher/analytics", label: "Phân tích phổ điểm", icon: BarChartIcon },
  { to: "/teacher/profile", label: "Hồ sơ giáo viên", icon: UserIcon }
];

export function TeacherLayout() {
  return (
    <PortalShell
      portalName="Cổng Giáo viên"
      portalBadge="Giáo viên"
      portalBadgeClass="tag-success"
      roleTitle="Giáo viên bộ môn"
      BrandIcon={BookOpenIcon}
      navItems={TEACHER_NAV}
    />
  );
}
