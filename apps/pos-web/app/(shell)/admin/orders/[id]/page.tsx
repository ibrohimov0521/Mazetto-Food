"use client";

import { useParams, useSearchParams } from "next/navigation";
import { AdminOrderDetail } from "../../../../../components/admin/admin-orders";
import { orderListHref } from "../../../../../components/admin/order-operations";
import { AdminPageHeader } from "../../../../../components/admin-shell/admin-page-header";

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const filters = useSearchParams().get("filters") ?? "";

  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Buyurtmalar", href: orderListHref(filters) },
          { label: "Detal" },
        ]}
        description="Filial, oshxona, yetkazish, to‘lov va chop holati bir joyda"
        title="Buyurtma"
      />
      <AdminOrderDetail filters={filters} key={params.id} orderId={params.id} />
    </>
  );
}
