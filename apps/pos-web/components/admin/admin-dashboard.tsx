"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { hasPermission } from "../../lib/auth";
import { useAuth } from "../auth/auth-provider";
import { canSwitchBranch, resolveAdminNav } from "../../lib/admin-nav";
import { Badge } from "../admin-ui/badge";
import { ButtonLink } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { DataTable, type DataTableColumn } from "../admin-ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "../admin-ui/feedback";
import { Select } from "../admin-ui/form";
import type { TabItem } from "../admin-ui/tabs";
import { InfoBox, StatGrid } from "../admin-ui/stat-box";
import {
  catalogVisibilityLabel,
  paymentMethodLabel,
  shiftTypeLabel,
} from "./people-branch-labels";

/*
 * Admin / menejer dashboard.
 *
 * OLDINGI HOLAT VA NIMA UCHUN O'ZGARDI.
 *
 *  1. To'rtta "bugungi" KPI va katalog sanog'idan boshqa hech narsa yo'q edi:
 *     davr tanlagichi yo'q, dinamika yo'q, top mahsulot yo'q, filial
 *     taqsimoti yo'q. Holbuki `/reports/sales` bularning HAMMASINI bitta
 *     javobda qaytaradi (`timeSeries`, `topProducts`, `branchBreakdown`,
 *     `paymentBreakdown`, `shiftBreakdown`) va u faqat hisobotlar ekranida
 *     ishlatilardi.
 *
 *  2. Yuklanish holati oltita ro'yxat chizig'i edi, yuklangan ko'rinish esa
 *     KPI setkasi — ya'ni har yuklashda maket siljiydi. Endi skelet
 *     yuklanadigan maketning O'ZI shaklida (`admin-shell/shell-content-skeleton.tsx`
 *     dagi model bo'yicha; u sahifa sarlavhasini ham chizadi, shuning uchun
 *     bu yerda faqat kontent qismi takrorlanadi).
 *
 *  3. `QuickLinks` yon menyuning aynan nusxasi edi — olib tashlandi. O'rniga
 *     har blok o'z kontekstidagi ekranga havola beradi.
 *
 * DAVR MANBASI. `/dashboard/summary` FAQAT bugunni biladi (backendda sana
 * parametri yo'q, faqat `branchId`). Shuning uchun davrga bog'liq hamma narsa
 * `/reports/sales` dan keladi va u `REPORT_SALES_VIEW` talab qiladi. Bu
 * ruxsat bo'lmasa davr tanlagichi UMUMAN ko'rsatilmaydi va ekran ochiq-oydin
 * "faqat bugun" deb turadi — ishlamaydigan tanlagich ko'rsatishdan yaxshiroq.
 */

export type DashboardVariant = "admin" | "manager";

type DashboardSummary = {
  todayRevenue: string | number;
  todayOrdersCount: number;
  activeShifts: number;
  averageOrderValue: string | number;
  branchId: string | null;
};

type SalesReport = {
  period: { from: string; to: string };
  revenue: string | number;
  orderCount: number;
  averageOrderValue: string | number;
  cashSales: string | number;
  cancelledOrders: number;
  paymentBreakdown: {
    paymentMethod: { id: string; code: string; name: string };
    amount: string | number;
    count: number;
  }[];
  branchBreakdown: {
    branch: { id: string; code: string; name: string };
    amount: string | number;
    orderCount: number;
  }[];
  shiftBreakdown: {
    id: string;
    branch: { id: string; name: string };
    cashier: { id: string; employeeCode: string; firstName: string; lastName?: string | null };
    shiftNumber: number;
    status: "OPEN" | "CLOSED";
    type?: string;
    orderCount: number;
    grossSales: string | number;
    cashSales: string | number;
  }[];
  topProducts: {
    productId: string | null;
    productName: string;
    quantity: string | number;
    amount: string | number;
  }[];
  timeSeries: {
    grain: "day" | "month";
    data: { date: string; amount: string | number; orderCount: number }[];
  };
};

type Branch = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  acceptsOrders: boolean;
  isTemporarilyClosed?: boolean;
  isOpen?: boolean;
  _count?: { employees: number; printers: number; devices: number; products: number };
};

type CatalogProduct = { catalogVisibility?: string };

type DashboardContext = {
  catalog: { products: number; canonical: number; categories: number } | null;
};

const operationTiles = [
  { key: "openOrders", label: "Ochiq buyurtmalar", hint: "Qabul, tayyorlash yoki topshirish kutilmoqda", path: "/admin/orders" },
  { key: "failedPrints", label: "Chop xatolari", hint: "Tekshiruv talab qiladigan chop ishlari", path: "/admin/receipts" },
  { key: "lowStock", label: "Kam qolgan zaxira", hint: "Kam qolgan yoki tugagan zaxira qatorlari", path: "/admin/inventory" },
  { key: "cashDifferences", label: "Kassa tafovutlari", hint: "Bugun yopilgan smenalarda", path: "/admin/shifts" },
  { key: "activeCouriers", label: "Faol kuryerlar", hint: "Jo‘natmani olib, yo‘lda bo‘lgan kuryerlar", path: "/admin/couriers" },
] as const;

type OperationalCounts = Partial<Record<(typeof operationTiles)[number]["key"], number | null>>;

type OpenOrderCount = { count: number; isCapped: boolean };

/*
 * Preset'lar `/reports/sales` ning `ReportQueryDto` dan — frontend sana
 * hisoblamaydi, davr chegarasi Asia/Tashkent bo'yicha backendda aniqlanadi.
 */
const presets: TabItem[] = [
  { key: "today", label: "Bugun" },
  { key: "yesterday", label: "Kecha" },
  { key: "last7days", label: "7 kun" },
  { key: "thisMonth", label: "Bu oy" },
];

/*
 * "Ochiq buyurtma" deb hisoblanadigan statuslar.
 *
 * NIMA UCHUN to‘rtta alohida so'rov: `GET /orders` bitta `status` qabul qiladi
 * va UMUMIY SONNI qaytarmaydi — faqat massiv. Sanoq shuning uchun sahifa
 * hajmi bilan CHEKLANGAN va yorliq buni ochiq aytadi ("100+"). To'g'ri yechim
 * backendda statuslar bo'yicha sanoq endpoint'i (hisobotda ko'rsatilgan).
 */
const openOrderStatuses = ["NEW", "CONFIRMED", "PREPARING", "READY"] as const;
const openOrderPageSize = 100;

export function AdminDashboard({
  variant = "admin",
}: {
  variant?: DashboardVariant;
}) {
  const { user } = useAuth();

  const canViewSummary = hasPermission(user, "DASHBOARD_VIEW");
  const canViewSales = hasPermission(user, "REPORT_SALES_VIEW");
  const canViewCatalog = hasPermission(user, "MENU_VIEW");
  const canViewBranches = hasPermission(user, "BRANCH_VIEW");
  const canViewOrders = hasPermission(user, "ORDER_VIEW");
  const canViewShifts = hasPermission(user, "SHIFT_VIEW_BRANCH");

  /*
   * Filial tanlagichi FAQAT global scope rol uchun. Branch-scoped rol
   * (ADMIN, BRANCH_MANAGER) boshqa filialni ko'rmaydi — backend baribir
   * o'zining filialiga qisqartiradi, ya'ni tanlagich yolg'on bo'lardi.
   */
  const canPickBranch = variant === "admin" && canSwitchBranch(user);

  const [preset, setPreset] = useState("today");
  const [branchId, setBranchId] = useState("");

  const effectiveBranchId = canPickBranch ? branchId : "";

  const branchContext = useApiResource<Branch[] | null>(
    () => canViewBranches ? apiFetch<Branch[]>("/branches") : Promise.resolve(null),
    [canViewBranches],
    "Filiallar yuklanmadi.",
  );
  const catalogContext = useApiResource<DashboardContext["catalog"]>(
    () => canViewCatalog ? loadCatalogCounts() : Promise.resolve(null),
    [canViewCatalog],
    "Katalog ko‘rsatkichlari yuklanmadi.",
  );
  const openOrdersContext = useApiResource<{ branchId: string; value: OpenOrderCount } | null>(
    async () => canViewOrders && variant === "manager"
      ? { branchId: effectiveBranchId, value: await loadOpenOrders(effectiveBranchId) }
      : null,
    [canViewOrders, effectiveBranchId, variant],
    "Ochiq buyurtmalar yuklanmadi.",
  );

  const enabledOperationPaths = useMemo(() => {
    const available = new Set(resolveAdminNav(user).flatMap((group) => group.items.map((item) => item.href)));
    return operationTiles.filter((tile) => available.has(tile.path));
  }, [user]);
  const canLoadOperations = variant === "admin" && canViewSummary && enabledOperationPaths.length > 0;
  const scopeKey = JSON.stringify([user?.id, user?.tenantId, user?.membershipId, user?.branchId, effectiveBranchId]);
  const operations = useApiResource<{ scopeKey: string; counts: OperationalCounts } | null>(
    async () => {
      if (!canLoadOperations) return null;
      const query = effectiveBranchId ? "?" + new URLSearchParams({ branchId: effectiveBranchId }).toString() : "";
      const data = await apiFetch<{ counts: OperationalCounts }>("/dashboard/operations" + query);
      return { scopeKey, counts: data.counts };
    },
    [canLoadOperations, scopeKey],
    "Jonli ko‘rsatkichlarni yuklab bo‘lmadi.",
  );
  const operationCounts = operations.data?.scopeKey === scopeKey ? operations.data.counts : null;

  // --- Bugungi operatsion holat (davrga bog'liq EMAS)
  const today = useApiResource<DashboardSummary | null>(
    () =>
      canViewSummary
        ? apiFetch<DashboardSummary>(
            `/dashboard/summary${effectiveBranchId ? `?branchId=${effectiveBranchId}` : ""}`,
          )
        : Promise.resolve(null),
    [canViewSummary, effectiveBranchId],
    "Bugungi ko'rsatkichlarni yuklab bo'lmadi.",
  );

  // --- Davr bo'yicha savdo
  const sales = useApiResource<SalesReport | null>(
    () => {
      if (!canViewSales) {
        return Promise.resolve(null);
      }

      const params = new URLSearchParams({ preset });

      if (effectiveBranchId) {
        params.set("branchId", effectiveBranchId);
      }

      return apiFetch<SalesReport>(`/reports/sales?${params.toString()}`);
    },
    [canViewSales, preset, effectiveBranchId],
    "Savdo ko'rsatkichlarini yuklab bo'lmadi.",
  );

  const branches = branchContext.data;
  const catalog = catalogContext.data;
  const openOrders = openOrdersContext.data?.branchId === effectiveBranchId
    ? openOrdersContext.data.value
    : null;
  const report = sales.data ?? null;
  const summary = today.data ?? null;

  const presetLabel =
    presets.find((item) => item.key === preset)?.label ?? "Bugun";

  const branchName = useMemo(() => {
    if (!effectiveBranchId) {
      return null;
    }

    return (
      branches?.find((branch) => branch.id === effectiveBranchId)?.name ?? null
    );
  }, [branches, effectiveBranchId]);

  const linksPreset = report ? preset : "today";
  const orderLinks = useMemo(
    () => ({
      all: ordersHref({ preset: linksPreset, branchId: effectiveBranchId }),
      paid: ordersHref({
        preset: linksPreset,
        branchId: effectiveBranchId,
        statusGroup: "paid",
      }),
      open: ordersHref({
        branchId: effectiveBranchId,
        statusGroup: "open",
      }),
    }),
    [effectiveBranchId, linksPreset],
  );

  const openShifts = useMemo(
    () =>
      (report?.shiftBreakdown ?? []).filter((shift) => shift.status === "OPEN"),
    [report],
  );

  const isLoading = today.isLoading || sales.isLoading;
  /*
   * Davr yoki filial almashganda FILTR QATORI joyida qolishi shart — aks
   * holda foydalanuvchi yuklanish paytida boshqaruvni yo'qotadi va tanlovini
   * o'zgartira olmaydi. Shuning uchun to'liq skelet faqat BIRINCHI yuklashda.
   */
  const hasLoadedOnce = Boolean(today.data || sales.data);
  const isInitialLoading = isLoading && !hasLoadedOnce;

  /*
   * Xatolar TO'PLAB ko'rsatiladi, lekin ekranni almashtirmaydi: uchta
   * so'rovdan biri yiqilsa qolgan ikkitasining ma'lumoti baribir foydali.
   * Har xato o'z "qayta urinish" tugmasi bilan keladi.
   */
  const failures = [
    today.error ? { message: today.error, retry: today.reload } : null,
    sales.error ? { message: sales.error, retry: sales.reload } : null,
    branchContext.error ? { message: branchContext.error, retry: branchContext.reload } : null,
    catalogContext.error ? { message: catalogContext.error, retry: catalogContext.reload } : null,
    openOrdersContext.error ? { message: openOrdersContext.error, retry: openOrdersContext.reload } : null,
  ].filter((item): item is { message: string; retry: () => void } =>
    Boolean(item),
  );

  const hasAnyData = Boolean(summary || report || catalog || branches || openOrders);

  if (isInitialLoading) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="grid min-w-0 gap-3 sm:gap-5">
      {canViewSales || canPickBranch ? (
        <Card>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2 p-3 sm:p-4">
            {canViewSales ? (
              <div aria-label="Hisobot davri" className="grid w-full min-w-0 grid-cols-4 gap-1 sm:w-fit" role="group">
                {presets.map(({ key, label }) => (
                  <button
                    aria-pressed={preset === key}
                    className={`min-h-11 min-w-0 rounded-mz-control border px-1.5 text-sm font-semibold sm:px-3 ${
                      preset === key
                        ? "border-mz-accent-strong bg-mz-accent-strong text-mz-white"
                        : "border-mz-border bg-mz-surface text-mz-text hover:bg-mz-surface-sunken"
                    }`}
                    key={key}
                    onClick={() => setPreset(key)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}

            {canPickBranch ? (
              <div className="w-full sm:w-64">
                <label
                  className="mb-1.5 block text-[13px] font-semibold text-mz-text"
                  htmlFor="dashboard-branch"
                >
                  Filial
                </label>
                <Select
                  className="min-h-11"
                  id="dashboard-branch"
                  onChange={(event) => setBranchId(event.target.value)}
                  value={branchId}
                >
                  <option value="">Barcha filiallar</option>
                  {(branches ?? []).map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <p className="sr-only">
              {canViewSales
                ? `Tushum davri: ${presetLabel}${branchName ? `, ${branchName}` : ""}. Ochiq buyurtmalar ayni damdagi holat.`
                : "Hozir faqat bugungi holat ko‘rsatilmoqda."}
            </p>
          </div>
        </Card>
      ) : null}

      {isLoading ? (
        <>
          <DashboardSkeleton />
          {failures.map((failure) => (
            <ErrorState key={failure.message} message={failure.message} onRetry={failure.retry} />
          ))}
        </>
      ) : (
        <>
      {!hasAnyData && failures.length === 0 ? (
        <Card>
          <EmptyState
            description="Sizning rolingizga dashboardda ko'rsatiladigan ko'rsatkichlar biriktirilmagan. Yon menyudan o'z bo'limingizni tanlang."
            icon="gauge"
            title="Ko'rsatiladigan ma'lumot yo'q"
          />
        </Card>
      ) : null}

      {canLoadOperations && (
        <section aria-labelledby="dashboard-operations-heading" className="min-w-0 rounded-mz-card border border-mz-border bg-mz-surface p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 border-b border-mz-border pb-2">
            <h2 id="dashboard-operations-heading" className="font-bold text-mz-text">Tezkor nazorat</h2>
            <span className="text-sm text-mz-text-muted">{branchName ?? "Ruxsat berilgan filiallar"}</span>
          </div>
          {operations.error ? <ErrorState message={operations.error} onRetry={operations.reload} /> : (
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-busy={operations.isLoading}>
              {enabledOperationPaths.map((tile) => {
                const count = operationCounts?.[tile.key];
                const href = tile.key === "openOrders"
                  ? ordersHref({ branchId: effectiveBranchId, statusGroup: "open" })
                  : tile.key === "failedPrints" ? "/admin/receipts#admin-print-queue"
                  : tile.key === "lowStock" ? "/admin/inventory#inventory-stock"
                  : tile.path;
                return (
                  <DashboardMetric
                    key={tile.key}
                    href={href}
                    layout="row"
                    label={tile.label}
                    hint={count == null ? (operations.isLoading ? "Yuklanmoqda…" : "Ma’lumot mavjud emas") : tile.hint}
                    tone={typeof count === "number" && count > 0 && tile.key !== "activeCouriers" ? "warning" : undefined}
                    value={typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? numberFormat.format(count) + " ta" : "—"}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}

      <KpiRow
        links={canViewOrders ? orderLinks : undefined}
        openOrders={openOrders}
        presetLabel={presetLabel}
        report={report}
        summary={summary}
      />

      {failures.map((failure) => (
        <ErrorState key={failure.message} message={failure.message} onRetry={failure.retry} />
      ))}

      {report && report.timeSeries.data.length > 1 ? (
        <TrendCard series={report.timeSeries} />
      ) : null}

      <div className="grid gap-5 xl:grid-cols-2">
        {report ? <TopProductsCard products={report.topProducts} /> : null}
        {report ? <PaymentMixCard rows={report.paymentBreakdown} /> : null}
      </div>

      {/*
        Filial taqsimoti FAQAT global ko'rish uchun ma'noli: branch-scoped
        rol baribir bitta filialni ko'radi va jadval bir qatorli bo'lardi.
      */}
      {report && !effectiveBranchId && report.branchBreakdown.length > 1 ? (
        <BranchBreakdownCard rows={report.branchBreakdown} />
      ) : null}

      {/*
        Menejer ko'rinishining O'ZIGA XOS bloki: ochiq smenalar va kassa
        holati. Menejerning kunlik ishi aynan shu — kassir smenasini ochib
        yopish, naqd farqini kuzatish.
      */}
      {variant === "manager" && canViewShifts ? (
        <OpenShiftsCard shifts={openShifts} />
      ) : null}

      {branches && variant === "manager" ? (
        <BranchReadinessCard branches={branches} />
      ) : null}

      {catalog ? <CatalogCard catalog={catalog} /> : null}
        </>
      )}
    </div>
  );
}

// --- Bloklar -----------------------------------------------------------------

function KpiRow({
  summary,
  report,
  openOrders,
  presetLabel,
  links,
}: {
  summary: DashboardSummary | null;
  report: SalesReport | null;
  openOrders: OpenOrderCount | null;
  presetLabel: string;
  links?: { all: string; paid: string; open: string } | undefined;
}) {
  if (!summary && !report && !openOrders) return null;

  const revenue = report?.revenue ?? summary?.todayRevenue;
  const orders = report?.orderCount ?? summary?.todayOrdersCount;
  const average = report?.averageOrderValue ?? summary?.averageOrderValue;
  const periodNote = report ? presetLabel : "Bugun";

  return (
    <section aria-label="Asosiy ko‘rsatkichlar" className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-4">
      <DashboardMetric href={links?.paid} hint={periodNote} label="Tushum" tone="brand" value={formatMoney(revenue)} />
      <DashboardMetric
        href={links?.all}
        hint={report ? `${periodNote} · ${report.cancelledOrders} ta bekor` : periodNote}
        label="Buyurtmalar"
        value={orders === undefined ? "—" : `${orders} ta`}
      />
      <DashboardMetric href={links?.paid} hint={periodNote} label="O‘rtacha chek" value={formatMoney(average)} />
      {openOrders ? (
        <DashboardMetric
          href={links?.open}
          hint="Hozir"
          label="Ochiq buyurtmalar"
          tone={openOrders.count ? "warning" : undefined}
          value={`${openOrders.count}${openOrders.isCapped ? "+" : ""} ta`}
        />
      ) : (
        <DashboardMetric
          hint="Hozir"
          label="Ochiq smenalar"
          value={summary ? `${summary.activeShifts} ta` : "—"}
        />
      )}
    </section>
  );
}

function DashboardMetric({ label, value, hint, href, tone, layout = "tile" }: {
  label: string;
  value: string;
  hint: string;
  href?: string | undefined;
  tone?: "brand" | "warning" | undefined;
  layout?: "tile" | "row";
}) {
  const color = tone === "brand" ? "border-mz-border bg-mz-surface text-mz-text"
    : tone === "warning" ? "border-mz-border bg-mz-warning-bg text-mz-warning"
      : "border-mz-border bg-mz-surface text-mz-text";
  const className = `min-h-11 min-w-0 rounded-mz-card border px-3 py-2 text-start ${color}`;
  const content = layout === "row" ? (
    <div className="flex min-h-10 min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-bold leading-tight">{label}</p>
        <p className="mt-0.5 break-words text-xs leading-tight">{hint}</p>
      </div>
      <p className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums">{value}</p>
      {href && <span aria-hidden="true" className="shrink-0 text-lg">›</span>}
    </div>
  ) : (
    <>
      <p className="text-[13px] font-semibold leading-tight">{label}</p>
      <p className={"mt-1 break-words text-lg font-bold leading-tight tabular-nums sm:text-2xl" + (tone === "brand" ? " text-end text-mz-text" : "")}>{value}</p>
      <p className="mt-1 text-[13px] leading-tight">{hint}</p>
    </>
  );
  return href ? (
    <Link className={`${className} block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mz-accent`} href={href} prefetch={false}>
      {content}
    </Link>
  ) : <div className={className}>{content}</div>;
}

function ordersHref({
  preset,
  branchId,
  statusGroup,
}: {
  preset?: string;
  branchId?: string;
  statusGroup?: "open" | "paid";
}): string {
  const params = new URLSearchParams();
  const range = preset ? dashboardPresetRange(preset) : null;

  if (range) {
    params.set("from", range.from);
    params.set("to", range.to);
  }

  if (branchId) {
    params.set("branchId", branchId);
  }

  if (statusGroup) {
    params.set("statusGroup", statusGroup);
  }

  const query = params.toString();
  return query ? `/admin/orders?${query}` : "/admin/orders";
}

function dashboardPresetRange(preset: string): { from: string; to: string } | null {
  const today = tashkentDateParts(new Date());
  let from = today;
  let to = today;

  if (preset === "yesterday") {
    from = addLocalDays(today, -1);
    to = from;
  } else if (preset === "last7days") {
    from = addLocalDays(today, -6);
  } else if (preset === "thisMonth") {
    from = { ...today, day: 1 };
  } else if (preset !== "today") {
    return null;
  }

  return { from: formatLocalDate(from), to: formatLocalDate(to) };
}

function tashkentDateParts(date: Date): { year: number; month: number; day: number } {
  const shifted = new Date(date.getTime() + 5 * 60 * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function addLocalDays(
  parts: { year: number; month: number; day: number },
  days: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function formatLocalDate(parts: { year: number; month: number; day: number }): string {
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/**
 * Dinamika — kunlar bo'yicha tushum.
 *
 * Kutubxona ishlatilmaydi: bu yerda kerak bo'lgani nisbiy balandlikdagi
 * ustunlar. Ekran o'quvchi uchun `<table>` ko'rinishi ham beriladi, chunki
 * ustunlarning o'zi hech qanday ma'no tashimaydi.
 */
function TrendCard({ series }: { series: SalesReport["timeSeries"] }) {
  const rows = series.data;
  const peak = Math.max(...rows.map((row) => toNumber(row.amount)), 1);

  return (
    <Card>
      <CardHeader
        description={
          series.grain === "day"
            ? "Kunlar bo'yicha tushum"
            : "Oylar bo'yicha tushum"
        }
        title="Dinamika"
      />
      <CardBody>
        <div className="mz-thin-scrollbar overflow-x-auto">
          <ul className="flex min-w-full items-end gap-1.5" role="presentation">
            {rows.map((row) => {
              const amount = toNumber(row.amount);
              const height = Math.max(4, Math.round((amount / peak) * 100));

              return (
                <li
                  className="flex min-w-8 flex-1 flex-col items-center gap-1.5"
                  key={row.date}
                >
                  <span className="flex h-32 w-full items-end">
                    <span
                      className="w-full rounded-t-mz-control bg-mz-accent"
                      style={{ height: `${height}%` }}
                      title={`${formatDay(row.date)}: ${formatMoney(row.amount)}`}
                    />
                  </span>
                  <span className="text-[13px] text-mz-text-muted">
                    {formatDay(row.date)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <table className="sr-only">
          <caption>Kunlar bo&apos;yicha tushum</caption>
          <thead>
            <tr>
              <th scope="col">Sana</th>
              <th scope="col">Tushum</th>
              <th scope="col">Buyurtma</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.date}>
                <td>{formatDay(row.date)}</td>
                <td>{formatMoney(row.amount)}</td>
                <td>{row.orderCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardBody>
    </Card>
  );
}

function TopProductsCard({
  products,
}: {
  products: SalesReport["topProducts"];
}) {
  const columns: DataTableColumn<SalesReport["topProducts"][number]>[] = [
    {
      key: "name",
      header: "Mahsulot",
      primary: true,
      render: (row) => (
        <span className="font-semibold text-mz-text">{row.productName}</span>
      ),
    },
    {
      key: "quantity",
      header: "Sotildi",
      align: "right",
      render: (row) => `${formatNumber(row.quantity)} ta`,
    },
    {
      key: "amount",
      header: "Tushum",
      align: "right",
      render: (row) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(row.amount)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        actions={
          <ButtonLink href="/admin/reports" size="sm" variant="ghost">
            Batafsil hisobot
          </ButtonLink>
        }
        description="Tushum bo'yicha eng yaxshi 10 pozitsiya"
        title="Top mahsulotlar"
      />
      <DataTable
        caption="Top mahsulotlar"
        columns={columns}
        emptyDescription="Tanlangan davrda sotuv bo'lmagan."
        emptyTitle="Sotuv yo'q"
        getRowKey={(row) => row.productId ?? row.productName}
        rows={products}
        scrollHeightClass="max-h-80"
      />
    </Card>
  );
}

function PaymentMixCard({ rows }: { rows: SalesReport["paymentBreakdown"] }) {
  const columns: DataTableColumn<SalesReport["paymentBreakdown"][number]>[] = [
    {
      key: "method",
      header: "To'lov usuli",
      primary: true,
      render: (row) => (
        <span className="font-semibold text-mz-text">
          {paymentMethodLabel(row.paymentMethod.code)}
        </span>
      ),
    },
    {
      key: "count",
      header: "Soni",
      align: "right",
      render: (row) => `${row.count} ta`,
    },
    {
      key: "amount",
      header: "Summa",
      align: "right",
      render: (row) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(row.amount)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        description="Tanlangan davrdagi tushumning usullar bo'yicha taqsimi"
        title="To'lov usullari"
      />
      <DataTable
        caption="To'lov usullari"
        columns={columns}
        emptyDescription="Tanlangan davrda to'lov qayd etilmagan."
        emptyTitle="To'lov yo'q"
        getRowKey={(row) => row.paymentMethod.id}
        rows={rows}
        scrollHeightClass="max-h-80"
      />
    </Card>
  );
}

function BranchBreakdownCard({
  rows,
}: {
  rows: SalesReport["branchBreakdown"];
}) {
  const columns: DataTableColumn<SalesReport["branchBreakdown"][number]>[] = [
    {
      key: "branch",
      header: "Filial",
      primary: true,
      render: (row) => (
        <span className="font-semibold text-mz-text">{row.branch.name}</span>
      ),
    },
    {
      key: "orders",
      header: "Buyurtma",
      align: "right",
      render: (row) => `${row.orderCount} ta`,
    },
    {
      key: "amount",
      header: "Tushum",
      align: "right",
      render: (row) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(row.amount)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        actions={
          <ButtonLink href="/admin/branches" size="sm" variant="ghost">
            Filiallar
          </ButtonLink>
        }
        description="Tanlangan davrda filiallar bo'yicha tushum"
        title="Filiallar bo'yicha"
      />
      <DataTable
        caption="Filiallar bo'yicha tushum"
        columns={columns}
        emptyTitle="Ma'lumot yo'q"
        getRowKey={(row) => row.branch.id}
        rows={rows}
      />
    </Card>
  );
}

/**
 * Ochiq smenalar — menejer ko'rinishi.
 *
 * BIZNES QOIDASI (bu yerda ko'rinadigan holga keltirilgan): bitta xodimning
 * filialda BITTA ochiq smenasi bo'ladi va u xodimning barcha vazifalari
 * uchun umumiy kassa hisoblanadi. Backend `findFirst({ employeeId, status:
 * OPEN })` bilan aynan shuni ta'minlaydi — smena turi (kassa/kuryer) ikkinchi
 * smena ochish huquqini bermaydi.
 */
function OpenShiftsCard({ shifts }: { shifts: SalesReport["shiftBreakdown"] }) {
  const columns: DataTableColumn<SalesReport["shiftBreakdown"][number]>[] = [
    {
      key: "cashier",
      header: "Xodim",
      primary: true,
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-mz-text">
            {[row.cashier.firstName, row.cashier.lastName]
              .filter(Boolean)
              .join(" ")}
          </p>
          <p className="truncate text-[13px] text-mz-text-muted">
            {row.cashier.employeeCode} · {row.branch.name}
          </p>
        </div>
      ),
    },
    {
      key: "type",
      header: "Smena",
      render: (row) => (
        <Badge tone="info">
          №{row.shiftNumber}
          {row.type ? ` · ${shiftTypeLabel(row.type)}` : ""}
        </Badge>
      ),
    },
    {
      key: "orders",
      header: "Buyurtma",
      align: "right",
      render: (row) => `${row.orderCount} ta`,
    },
    {
      key: "cash",
      header: "Naqd",
      align: "right",
      hideOnMobile: true,
      render: (row) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(row.cashSales)}
        </span>
      ),
    },
    {
      key: "gross",
      header: "Jami",
      align: "right",
      render: (row) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(row.grossSales)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        actions={
          <ButtonLink href="/admin/shifts" size="sm" variant="ghost">
            Barcha smenalar
          </ButtonLink>
        }
        description="Har xodimda filial bo'yicha bitta umumiy kassa smenasi bo'ladi"
        title="Ochiq kassa smenalari"
      />
      <DataTable
        caption="Ochiq kassa smenalari"
        columns={columns}
        emptyDescription="Tanlangan davrda ochiq smena topilmadi. Kassir smenani kassa ekranidan ochadi."
        emptyIcon="clock"
        emptyTitle="Ochiq smena yo'q"
        getRowKey={(row) => row.id}
        rows={shifts}
        scrollHeightClass="max-h-80"
      />
    </Card>
  );
}

/**
 * Filial tayyorligi — menejer ko'rinishi.
 *
 * `/branches` javobidagi `_count` va `isOpen` maydonlari ilgari umuman
 * ishlatilmasdi. Menejer uchun eng muhim savol "filialim buyurtma
 * qabul qilyaptimi va kassa/printer joyidami" — javob shu yerda.
 */
function BranchReadinessCard({ branches }: { branches: Branch[] }) {
  const columns: DataTableColumn<Branch>[] = [
    {
      key: "name",
      header: "Filial",
      primary: true,
      render: (branch) => (
        <span className="font-semibold text-mz-text">{branch.name}</span>
      ),
    },
    {
      key: "state",
      header: "Holat",
      render: (branch) => (
        <div className="flex flex-wrap justify-end gap-1 md:justify-start">
          {branch.isActive ? null : <Badge tone="danger">Faol emas</Badge>}
          {branch.isTemporarilyClosed ? (
            <Badge tone="warning">Vaqtincha yopiq</Badge>
          ) : null}
          <Badge tone={branch.acceptsOrders ? "success" : "warning"}>
            {branch.acceptsOrders ? "Buyurtma oladi" : "Buyurtma olmaydi"}
          </Badge>
          {branch.isOpen === undefined ? null : (
            <Badge tone={branch.isOpen ? "success" : "neutral"}>
              {branch.isOpen ? "Ish vaqtida" : "Ish vaqtidan tashqari"}
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: "employees",
      header: "Xodim",
      align: "right",
      render: (branch) => `${branch._count?.employees ?? 0} ta`,
    },
    {
      key: "devices",
      header: "Kassa qurilmasi",
      align: "right",
      hideOnMobile: true,
      render: (branch) => `${branch._count?.devices ?? 0} ta`,
    },
    {
      key: "printers",
      header: "Printer",
      align: "right",
      hideOnMobile: true,
      render: (branch) => `${branch._count?.printers ?? 0} ta`,
    },
  ];

  return (
    <Card>
      <CardHeader
        actions={
          <ButtonLink href="/admin/branches" size="sm" variant="ghost">
            Filial sozlamalari
          </ButtonLink>
        }
        description="Buyurtma qabuli, xodim va qurilma soni"
        title="Filial tayyorligi"
      />
      <DataTable
        caption="Filial tayyorligi"
        columns={columns}
        emptyTitle="Filial topilmadi"
        getRowKey={(branch) => branch.id}
        rows={branches}
      />
    </Card>
  );
}

function CatalogCard({
  catalog,
}: {
  catalog: NonNullable<DashboardContext["catalog"]>;
}) {
  return (
    <Card>
      <CardHeader
        actions={
          <ButtonLink href="/admin/products" size="sm" variant="ghost">
            Mahsulotlar
          </ButtonLink>
        }
        description="Menyu tuzilmasining hozirgi holati"
        title="Katalog"
      />
      <CardBody>
        <StatGrid>
          <InfoBox
            description={catalogVisibilityLabel("CANONICAL")}
            icon="utensils"
            label="Ommaviy menyu"
            tone="brand"
            value={`${catalog.canonical} ta`}
          />
          <InfoBox
            description="Arxiv va ichki pozitsiyalar bilan"
            icon="boxes"
            label="Jami mahsulot"
            value={`${catalog.products} ta`}
          />
          <InfoBox
            icon="folder"
            label="Kategoriyalar"
            value={`${catalog.categories} ta`}
          />
        </StatGrid>
      </CardBody>
    </Card>
  );
}

/**
 * Yuklanish skeleti.
 *
 * MUHIM: shakl YUKLANADIGAN maketning o'zi — filtr qatori, 4 ta KPI, keyin
 * kartochkalar. Ilgari bu yerda oltita ro'yxat chizig'i turardi va har
 * yuklashda maket sakrab ketardi.
 */
function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="grid gap-5">
      <span className="sr-only">Yuklanmoqda</span>
      <Skeleton className="h-20 w-full" />
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton className="h-20 w-full" key={index} />
        ))}
      </div>
      <Skeleton className="h-56 w-full" />
      <div className="grid gap-5 xl:grid-cols-2">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    </div>
  );
}

// --- Yuklovchilar ------------------------------------------------------------

async function loadCatalogCounts(): Promise<
  NonNullable<DashboardContext["catalog"]>
> {
  const [products, categories] = await Promise.all([
    apiFetch<CatalogProduct[]>("/menu/products?includeInactive=true"),
    apiFetch<unknown[]>("/menu/categories?includeInactive=true"),
  ]);

  return {
    products: products.length,
    canonical: products.filter((item) => item.catalogVisibility === "CANONICAL")
      .length,
    categories: categories.length,
  };
}

async function loadOpenOrders(branchId: string): Promise<OpenOrderCount> {
  const pages = await Promise.all(
    openOrderStatuses.map((status) => {
      const params = new URLSearchParams({ status, limit: String(openOrderPageSize) });
      if (branchId) params.set("branchId", branchId);
      return apiFetch<unknown[]>(`/orders?${params}`);
    }),
  );

  return {
    count: pages.reduce((sum, page) => sum + page.length, 0),
    // Kamida bitta status sahifasi to'lgan bo'lsa haqiqiy son kattaroq.
    isCapped: pages.some((page) => page.length >= openOrderPageSize),
  };
}

// --- Formatlash --------------------------------------------------------------

const numberFormat = new Intl.NumberFormat("uz-UZ");

function toNumber(value: string | number | undefined): number {
  const numeric = typeof value === "number" ? value : Number(value);

  return Number.isFinite(numeric) ? numeric : 0;
}

function formatMoney(value: string | number | undefined): string {
  if (value === undefined || value === null) {
    return "—";
  }

  const numeric = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(numeric)) {
    return "—";
  }

  return `${numberFormat.format(Math.round(numeric))} so'm`;
}

function formatNumber(value: string | number): string {
  const numeric = typeof value === "number" ? value : Number(value);

  return Number.isFinite(numeric) ? numberFormat.format(numeric) : "—";
}

/** `2026-09-12` → `12.09`. Uzun davrda ustun yorliqlari sig'ishi uchun. */
function formatDay(value: string): string {
  const parts = value.slice(0, 10).split("-");

  if (parts.length !== 3) {
    return value;
  }

  return `${parts[2]}.${parts[1]}`;
}
