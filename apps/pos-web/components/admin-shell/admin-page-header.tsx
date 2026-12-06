"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { findAdminNavGroup, findAdminNavItem } from "../../lib/admin-nav";
import { ButtonLink } from "../admin-ui/button";
import { Icon } from "../admin-ui/icon";

/*
 * Sahifa sarlavhasi + breadcrumb + harakat tugmalari.
 *
 * Mavjud `AuthShell` dagi "Orqaga" tugmasi o'rniga breadcrumb ishlatiladi —
 * u qayerdaligini ham, qayerga qaytishni ham bir vaqtda ko'rsatadi.
 */

export type AdminBreadcrumbItem = {
  label: string;
  href?: string;
};

export function AdminPageHeader({
  title,
  description,
  breadcrumbs,
  actions,
  backHref,
  backLabel = "Orqaga",
}: {
  title: string;
  description?: string;
  breadcrumbs?: AdminBreadcrumbItem[];
  actions?: React.ReactNode;
  /** Ichki sahifalarda tarixga emas, aniq ota-sahifaga qaytadi. */
  backHref?: string;
  backLabel?: string;
}) {
  const pathname = usePathname();
  const currentItem = findAdminNavItem(pathname);
  const currentGroup = findAdminNavGroup(pathname);
  const isTopLevelNavigationPage = currentItem?.href === pathname;
  const navigationBreadcrumbs =
    isTopLevelNavigationPage && currentItem && currentGroup
      ? currentGroup.id === "home"
        ? [{ label: "Bosh sahifa" }]
        : [
            { label: "Bosh sahifa", href: "/admin/dashboard" },
            { label: currentGroup.label },
            { label: currentItem.label },
          ]
      : undefined;
  const effectiveBreadcrumbs = navigationBreadcrumbs ?? breadcrumbs;

  return (
    <header className="mb-2 border-b border-mz-border pb-2 sm:mb-3">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-[1_1_10rem] items-start gap-1.5">
          {backHref ? (
            <ButtonLink
              aria-label={backLabel}
              className="shrink-0"
              href={backHref}
              size="sm"
              title={backLabel}
              variant="ghost"
            >
              <Icon className="h-4 w-4" name="chevronLeft" />
              <span>{backLabel}</span>
            </ButtonLink>
          ) : null}

          <div className="min-w-0">
            {effectiveBreadcrumbs && effectiveBreadcrumbs.length > 0 ? (
              <nav aria-label="Sahifa yo‘li" className="mb-0.5">
                <ol className="flex flex-wrap items-center gap-0.5 text-[13px] leading-snug font-medium text-mz-text-muted">
                  {effectiveBreadcrumbs.map((crumb, index) => {
                    const isLast = index === effectiveBreadcrumbs.length - 1;

                    return (
                      <li
                        className={index < effectiveBreadcrumbs.length - 2 && effectiveBreadcrumbs.length > 3 ? "hidden items-center gap-1 sm:flex" : "flex min-w-0 items-center gap-1"}
                        key={`${crumb.label}-${index}`}
                      >
                        {crumb.href && !isLast ? (
                          <Link
                            className="inline-flex min-h-6 items-center rounded-mz-control px-1 transition hover:text-mz-accent hover:underline"
                            href={crumb.href}
                          >
                            {crumb.label}
                          </Link>
                        ) : (
                          <span
                            aria-current={isLast ? "page" : undefined}
                            className="px-1 py-0.5"
                          >
                            {crumb.label}
                          </span>
                        )}
                        {!isLast ? (
                          <Icon
                            className="h-3 w-3 text-mz-text-faint"
                            name="chevronRight"
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              </nav>
            ) : null}

            <h1 className="break-words text-xl font-bold text-mz-text sm:text-2xl">
              {title}
            </h1>

            {description ? (
              <p className="mt-0.5 text-[13px] text-mz-text-muted">
                {description}
              </p>
            ) : null}
          </div>
        </div>

        {actions ? (
          <div className="flex min-w-0 max-w-full flex-wrap justify-start gap-1.5 md:max-w-[55%] md:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}
