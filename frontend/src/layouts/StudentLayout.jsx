import React from "react";
import { PortalShell } from "./PortalShell";
import {
  GraduationCapIcon,
  HomeIcon,
  FileEditIcon,
  ClockHistoryIcon,
  UserIcon
} from "../components/Icons";

const STUDENT_NAV = [
  { to: "/student", end: true, label: "Tổng quan học tập", icon: HomeIcon },
  { to: "/student/exams", label: "Phòng luyện đề", icon: FileEditIcon },
  { to: "/student/history", label: "Kết quả đã thi", icon: ClockHistoryIcon },
  { to: "/student/profile", label: "Hồ sơ học sinh", icon: UserIcon }
];

export function StudentLayout() {
  return (
    <PortalShell
      portalName="Cổng Học sinh"
      portalBadge="Học sinh"
      portalBadgeClass="tag-accent"
      roleTitle="Học sinh THPT"
      BrandIcon={GraduationCapIcon}
      navItems={STUDENT_NAV}
    />
  );
}
