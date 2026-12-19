import { AdminTelegramCampaign } from "../../../../../components/admin/admin-telegram-campaign";
import { AdminTelegramSections } from "../../../../../components/admin/admin-telegram-sections";
import { AdminPageHeader } from "../../../../../components/admin-shell/admin-page-header";

export default function TelegramPage() {
  return (
    <>
      <AdminPageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Telegram" },
          { label: "Reklama natijalari" },
        ]}
        description="Reklama xabarlari qanday yetkazilganini ko‘ring. Yangi reklama admin bot orqali yuboriladi."
        title="Reklama natijalari"
      />
      <AdminTelegramSections />
      <AdminTelegramCampaign />
    </>
  );
}
