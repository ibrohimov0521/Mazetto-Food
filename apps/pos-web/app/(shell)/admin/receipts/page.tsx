"use client";

import { Suspense } from "react";

import { AdminReceiptsPage } from "../../../../components/admin/admin-receipts";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function AdminReceiptsPageRoute() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Moliya" },
          { label: "Cheklar" },
        ]}
        description="Chek holati va printer drayveri javobi"
        title="Cheklar"
      />
      <Suspense fallback={null}><AdminReceiptsPage /></Suspense>
    </>
  );
}
