"use client";

import { AdminRolesPage } from "../../../../components/admin/admin-roles";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function RolesPage() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Odamlar" },
          { label: "Rollar" },
        ]}
        description="Rollar va ruxsatlar ro‘yxati. Bu yerda ularni faqat ko‘rish mumkin."
        title="Rollar va ruxsatlar"
      />
      <AdminRolesPage />
    </>
  );
}
