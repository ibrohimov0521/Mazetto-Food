"use client";

import { AdminDashboard } from "../../../components/admin/admin-dashboard";
import { AdminPageHeader } from "../../../components/admin-shell/admin-page-header";
import { useAuth } from "../../../components/auth/auth-provider";
import { ButtonLink } from "../../../components/admin-ui/button";
import { Card, CardBody, CardHeader } from "../../../components/admin-ui/card";
import { checkRouteAccess } from "../../../lib/route-access";

const moneyLinks = [
  {
    href: "/admin/reports",
    title: "Hisobotlar",
    description: "Savdo, mahsulot, xodim, xarajat va Z-hisobot",
  },
  {
    href: "/admin/payments",
    title: "To'lovlar",
    description: "Barcha kanallar bo'yicha to'lov daftari",
  },
  {
    href: "/admin/receipts",
    title: "Cheklar",
    description: "Chek holati va printer drayveri javobi",
  },
  {
    href: "/admin/expenses",
    title: "Xarajatlar",
    description: "Filial xarajatlari va smena kassa hisobi",
  },
  {
    href: "/admin/shifts",
    title: "Smenalar",
    description: "Kutilgan, topshirilgan naqd va farq",
  },
];

export default function AccountingPage() {
  const { user } = useAuth();
  const visibleLinks = moneyLinks.filter(
    (link) => checkRouteAccess(user, link.href) === "allowed",
  );

  return (
    <>
      <AdminPageHeader
        breadcrumbs={[{ label: "Buxgalteriya" }, { label: "Umumiy" }]}
        description="Barcha filiallar bo'yicha bugungi moliyaviy ko'rsatkichlar"
        title="Buxgalteriya"
      />

      <div className="grid gap-5">
        {visibleLinks.length > 0 ? (
          <Card>
            <CardHeader
              description="Sizning ruxsatingiz bo'yicha ochiladigan bo'limlar"
              title="Pul va hisobot bo'limlari"
            />
            <CardBody>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleLinks.map((link) => (
                  <li
                    className="flex flex-col gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3"
                    key={link.href}
                  >
                    <ButtonLink
                      className="w-full"
                      href={link.href}
                      variant="secondary"
                    >
                      {link.title}
                    </ButtonLink>
                    <p className="text-[13px] text-mz-text-muted">{link.description}</p>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ) : null}

        <AdminDashboard />
      </div>
    </>
  );
}
