"use client";

import { Suspense } from "react";
import { AdminShiftsPage } from "../../../../components/admin/admin-shifts";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function AdminShiftsPageRoute() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Moliya" },
          { label: "Smenalar" },
        ]}
        description="Xodimlarning umumiy kassasi va smena solishtiruvi"
        title="Smenalar"
      />
      <Suspense fallback={<p className="px-4 text-sm text-mz-text-muted" role="status">Smenalar yuklanmoqda…</p>}>
        <AdminShiftsPage />
      </Suspense>
    </>
  );
}
