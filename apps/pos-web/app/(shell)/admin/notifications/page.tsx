import { AdminNotificationsPage } from "../../../../components/admin/admin-notifications";
import { AdminTelegramSections } from "../../../../components/admin/admin-telegram-sections";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function TelegramPage() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Telegram" },
          { label: "Yetkazish xatolari" },
        ]}
        description="Mijoz va xodimlarga yuborilmay qolgan buyurtma xabarlarini tekshiring."
        title="Yetkazish xatolari"
      />
      <AdminTelegramSections />
      <AdminNotificationsPage />
    </>
  );
}
