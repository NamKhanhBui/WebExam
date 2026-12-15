import React from "react";
import { PortalShell } from "./PortalShell";
import {
  ShieldIcon,
  HomeIcon,
  UserIcon,
  FolderIcon,
  DatabaseIcon,
  BarChartIcon,
  BookOpenIcon,
  SettingsIcon
} from "../components/Icons";

const ADMIN_NAV = [
  { to: "/admin", end: true, label: "Tổng quan hệ thống", icon: HomeIcon },
  { to: "/admin/users", label: "Tài khoản nhà trường", icon: UserIcon },
  { to: "/admin/exams", label: "Kho đề toàn trường", icon: FolderIcon },
  { to: "/admin/question-bank", label: "Ngân hàng câu hỏi", icon: DatabaseIcon },
  { to: "/admin/analytics", label: "Phân tích phổ điểm", icon: BarChartIcon },
  { to: "/admin/violations", label: "Nhật ký vi phạm", icon: ShieldIcon },
  { to: "/admin/settings", label: "Cấu hình nhà trường", icon: SettingsIcon },
  { to: "/admin/profile", label: "Hồ sơ quản trị", icon: BookOpenIcon }
];

export function AdminLayout() {
  return (
    <PortalShell
      portalName="Cổng Quản trị"
      portalBadge="Admin"
      portalBadgeClass="tag-danger"
      roleTitle="Ban giám hiệu / Admin"
      BrandIcon={ShieldIcon}
      navItems={ADMIN_NAV}
    />
  );
}
