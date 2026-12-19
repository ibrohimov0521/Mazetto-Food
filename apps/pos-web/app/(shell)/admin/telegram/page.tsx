import { AdminTelegramStatisticsPage } from "../../../../components/admin/admin-telegram-statistics";
import { AdminTelegramSections } from "../../../../components/admin/admin-telegram-sections";
import { AdminPageHeader } from "../../../../components/admin-shell/admin-page-header";

export default function TelegramPage() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Telegram" },
          { label: "Auditoriya" },
        ]}
        description="Botga bog‘langan mijozlar va Telegram orqali kelgan buyurtmalar."
        title="Auditoriya"
      />
      <AdminTelegramSections />
      <AdminTelegramStatisticsPage />
    </>
  );
}
