"use client";

import { AdminRolesPage } from "../../../../components/admin/admin-roles";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";
import { useAuth } from "../../../../components/auth/auth-provider";
import { hasPermission } from "../../../../lib/auth";

export default function RolesPage() {
  const { user } = useAuth();
  const canViewPermissions = hasPermission(user, "PERMISSION_VIEW");
  const canManage = canViewPermissions && hasPermission(user, "ROLE_MANAGE");
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Odamlar" },
          { label: "Rollar" },
        ]}
        description={canManage
          ? "Tizim rollarini ko‘ring yoki maxsus rol uchun ruxsatlarni belgilang."
          : canViewPermissions ? "Rollar va ularga berilgan ruxsatlarni ko‘ring." : "Rollarni ko‘ring. Matritsa uchun ruxsatlarni ko‘rish huquqi kerak."}
        title="Rollar va ruxsatlar"
      />
      <AdminRolesPage />
    </>
  );
}
