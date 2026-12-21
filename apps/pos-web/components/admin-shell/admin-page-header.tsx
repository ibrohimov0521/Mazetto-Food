"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { findAdminNavGroup, findAdminNavItem } from "../../lib/admin-nav";
import { Icon } from "../admin-ui/icon";

/** Admin page title, in-panel breadcrumbs. */

export type AdminBreadcrumbItem = {
  label: string;
  href?: string;
};

export function AdminPageHeader({
  title,
  description,
  breadcrumbs,
  actions,
}: {
  title: string;
  description?: string;
  breadcrumbs?: AdminBreadcrumbItem[];
  actions?: React.ReactNode;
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
            ...(currentGroup.label.trim() === currentItem.label.trim() ? [] : [{ label: currentGroup.label }]),
            { label: currentItem.label },
          ]
      : undefined;
  const effectiveBreadcrumbs = navigationBreadcrumbs ?? breadcrumbs;

  return (
    <header className="mb-2 border-b border-mz-border pb-2 sm:mb-3">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-[1_1_10rem]">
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
                          onNavigate={(event) => {
                            if (!window.dispatchEvent(new CustomEvent("mazetto:admin-back", {
                              cancelable: true,
                              detail: { href: crumb.href },
                            }))) event.preventDefault();
                          }}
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

        {actions ? (
          <div className="flex min-w-0 max-w-full flex-wrap justify-start gap-1.5 md:max-w-[55%] md:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}
