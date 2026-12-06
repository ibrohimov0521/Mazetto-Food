"use client";

import { useParams } from "next/navigation";
import { PermissionGuard } from "../../../../../../components/auth/permission-guard";
import { ReceiptPreview } from "../../../../../../components/staff/receipt-preview";

// Keep browser print output outside the general admin shell. Unlike /pos/receipt,
// this authorized report does not require a staff shift or expose POS actions.
export default function AdminReceiptPreviewPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <PermissionGuard permission="ADMIN_ACCESS">
      <PermissionGuard permission="RECEIPT_VIEW">
        <ReceiptPreview id={id} administrative />
      </PermissionGuard>
    </PermissionGuard>
  );
}
