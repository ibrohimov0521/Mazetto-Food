"use client";

import { useParams } from "next/navigation";
import { ReceiptPreview } from "../../../../../components/staff/receipt-preview";

export default function PosReceiptPage() {
  const { id } = useParams<{ id: string }>();
  return <ReceiptPreview id={id} />;
}
