"use client";

import { AdminOnlineOrdersPage } from "../../../../components/admin/admin-online-orders";
import { AdminOrderNavigation } from "../../../../components/admin-shell/admin-order-navigation";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function OnlineOrdersPage() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Operatsiya" },
          { label: "Sayt va bot buyurtmalari" },
        ]}
        description="Sayt va Telegram buyurtmalarini tasdiqlash, bekor qilish va kuryerga biriktirish"
        title="Onlayn buyurtmalar navbati"
      />
      <AdminOrderNavigation />
      <AdminOnlineOrdersPage />
    </>
  );
}
