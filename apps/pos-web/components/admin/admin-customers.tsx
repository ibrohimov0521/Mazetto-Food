"use client";

import { SearchInput } from "../ui/search-input";

import { DirectoryDisclosure } from "./directory-disclosure";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { useAdminResultId } from "../../lib/use-admin-result-id";
import { useApiResource } from "../../lib/use-api-resource";
import {
  formatDateTime,
  formatMoney,
  maskPhone,
} from "../../lib/order-display";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import { DataTable, RowAction, type DataTableColumn } from "../admin-ui/data-table";
import { ErrorState, Skeleton } from "../admin-ui/feedback";
import { FilterBar, FormField, Select } from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { Pagination } from "../admin-ui/pagination";
import { InfoBox, StatGrid } from "../admin-ui/stat-box";
import { useAuth } from "../auth/auth-provider";
import { useToast } from "../admin-ui/toast";

/*
 * Mijozlar ro'yxati.
 *
 * BU EKRAN FAQAT O'QISH — va bu backend holati, tanlov emas.
 * `apps/backend/src/modules/customers/customers.controller.ts` da admin
 * tomoni uchun faqat `GET /customers` va `GET /customers/statistics` bor.
 * Mijozni bloklash, ma'lumotini tahrirlash, izoh qo'shish yoki bonusni
 * qo'lda o'zgartirish endpoint'i YO'Q (bonus faqat buyurtma oqimida
 * hisoblanadi). Shuning uchun bu yerda hech qanday "saqlash" tugmasi yo'q —
 * ishlamaydigan tugma qo'yish yomonroq bo'lardi. Kerakli endpointlar
 * hisobotda sanab o'tilgan.
 *
 * PII. Telefon raqamlari ro'yxatda qisman yashirilgan. To'liq ko'rish uchun
 * qatordagi tugma bosiladi — ochish harakati ONGLI bo'lishi uchun.
 *
 * Qidiruv va kanal filtri serverda, restoran doirasida va sahifalashdan
 * oldin qo‘llanadi. Statistika qidiruvdan mustaqil yuklanadi.
 */

const pageSize = 50;

type Customer = {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  telegramUserId?: string | null;
  telegramLinkedAt?: string | null;
  bonusBalance: string;
  createdAt: string;
  _count?: { customerOrders: number; favorites: number };
};

type CustomerStats = {
  customers: number;
  onlineOrders: number;
  bonusLiability: string;
};

export function AdminCustomersPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const result = useAdminResultId("customerId");
  const canDelete = hasPermission(user, "CUSTOMER_DELETE");
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState("");
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<Customer | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [search, setSearch] = useState("");
  const [statsRefresh, setStatsRefresh] = useState(0);
  const normalizedQuery = query.trim();
  const waitingForSearch = normalizedQuery !== search;

  useEffect(() => {
    if (!waitingForSearch) return;
    const timeout = window.setTimeout(() => {
      setOffset(0);
      setSearch(normalizedQuery);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [normalizedQuery, waitingForSearch]);

  const params = result.id ? new URLSearchParams({ customerId: result.id, limit: "1" }) : new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
  if (!result.id) {
    if (search) params.set("search", search);
    if (channel) params.set("channel", channel);
  }
  const listUrl = "/customers/directory?" + params;
  const { data, isLoading, error, reload: load } = useApiResource(
    async () => ({
      url: listUrl,
      ...(await apiFetch<{ items: Customer[]; hasMore: boolean }>(listUrl)),
    }),
    [listUrl],
    "Mijozlarni yuklab bo'lmadi.",
  );
  const { data: stats } = useApiResource(
    () => apiFetch<CustomerStats>("/customers/statistics"),
    [statsRefresh],
    "Mijozlar statistikasini yuklab bo'lmadi.",
  );
  const pending = isLoading || waitingForSearch || Boolean(data && !error && data.url !== listUrl);
  const customers = pending || error ? [] : (data?.items ?? []);
  const visibleSelection = customers.filter((item) => selectedIds.includes(item.id)).map((item) => item.id);
  const hasFilters = Boolean(normalizedQuery || channel || result.id);

  function togglePhone(id: string): void {
    setRevealedIds((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  async function deleteSelected(): Promise<void> {
    if (!visibleSelection.length) return;
    if (!window.confirm(`${visibleSelection.length} ta mijozni bazadan butunlay o'chirishni tasdiqlaysizmi? Buyurtma tarixi bor mijozlar o'chirilmaydi.`)) return;
    try {
      await apiFetch("/customers/bulk", {
        method: "DELETE",
        body: JSON.stringify({ ids: visibleSelection }),
      });
      setSelectedIds([]);
      load();
      setStatsRefresh((current) => current + 1);
    } catch (caught) {
      showToast(
        caught instanceof Error ? caught.message : "Mijozlarni o'chirib bo'lmadi.",
        "danger",
      );
    }
  }

  const columns: DataTableColumn<Customer>[] = [
    {
      key: "customer",
      header: "Mijoz",
      primary: true,
      render: (customer) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-mz-text">{customer.name}</p>
          <p className="truncate text-xs text-mz-text-muted md:hidden">
            {maskPhone(customer.phone)} · {customer.telegramUserId ? "Telegram" : "Sayt"} · {customer._count?.customerOrders ?? 0} ta
          </p>
          {customer.email ? (
            <p className="hidden truncate text-[13px] text-mz-text-muted md:block">{customer.email}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "phone",
      header: "Telefon",
      hideOnMobile: true,
      render: (customer) => {
        const isRevealed = revealedIds.has(customer.id);

        return (
          <span className="inline-flex items-center gap-2">
            <span className={isRevealed ? "text-mz-text" : "text-mz-text-muted"}>
              {isRevealed ? customer.phone : maskPhone(customer.phone)}
            </span>
            <Button
              /*
               * `aria-label` da mijoz ismi bor: jadvalda 50 ta bir xil
               * "Ko'rsatish" tugmasi ekran o'quvchi uchun farqlanmasdi.
               */
              aria-label={
                isRevealed
                  ? `${customer.name} raqamini yashirish`
                  : `${customer.name} to'liq raqamini ko'rsatish`
              }
              aria-pressed={isRevealed}
              onClick={() => togglePhone(customer.id)}
              variant="ghost"
            >
              {isRevealed ? "Yashirish" : "Ko'rsatish"}
            </Button>
          </span>
        );
      },
    },
    {
      key: "channel",
      header: "Kanal",
      hideOnMobile: true,
      render: (customer) =>
        customer.telegramUserId ? (
          <Badge tone="info">Telegram</Badge>
        ) : (
          <Badge tone="neutral">Sayt</Badge>
        ),
    },
    {
      key: "orders",
      header: "Buyurtma",
      hideOnMobile: true,
      align: "right",
      render: (customer) => `${customer._count?.customerOrders ?? 0} ta`,
    },
    {
      key: "bonus",
      header: "Bonus",
      align: "right",
      hideOnMobile: true,
      render: (customer) => (
        <span className="font-semibold tabular-nums text-mz-text">
          {formatMoney(customer.bonusBalance)}
        </span>
      ),
    },
    {
      key: "created",
      header: "Ro'yxatdan o'tgan",
      align: "right",
      hideOnMobile: true,
      render: (customer) => (
        <span className="text-[13px] text-mz-text-muted">
          {formatDateTime(customer.createdAt)}
        </span>
      ),
    },
  ];

  if (isLoading && !data) {
    return (
      <div aria-busy="true" className="grid gap-5">
        <span className="sr-only">Yuklanmoqda</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton className="h-20 w-full" key={index} />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      {error ? <ErrorState message={error} onRetry={load} /> : null}

      <Card>
        <CardHeader
          actions={canDelete && visibleSelection.length ? (
            <Button onClick={() => void deleteSelected()} size="sm" variant="danger">
              {visibleSelection.length} ta o&apos;chirish
            </Button>
          ) : undefined}
          title="Mijozlar bazasi"
        />

        <FilterBar>
          <div className="min-w-0 flex-1 basis-full md:basis-auto">
            <SearchInput
              aria-label="Mijozlar bazasidan qidirish"
              maxLength={120}
              onChange={(event) => {
                setSelectedIds([]);
                setQuery(event.target.value);
              }}
              placeholder="Ism, telefon yoki email"
              value={query}
            />
          </div>
          <DirectoryDisclosure
            className="w-full rounded-mz-control border border-mz-border bg-mz-surface md:w-auto"
            title={channel ? "Kanal filtri · faol" : "Kanal filtri"}
          >
          <div className="min-w-0">
            <FormField label="Kanal">
              {(props) => (
                <Select
                  {...props}
                  onChange={(event) => {
                    setSelectedIds([]);
                    setOffset(0);
                    setChannel(event.target.value);
                  }}
                  value={channel}
                >
                  <option value="">Barcha kanallar</option>
                  <option value="TELEGRAM">Telegram</option>
                  <option value="WEB">Sayt</option>
                </Select>
              )}
            </FormField>
          </div>
          </DirectoryDisclosure>
          {hasFilters ? (
            <Button
              onClick={() => {
                result.clear();
                setSelectedIds([]);
                setOffset(0);
                setQuery("");
                setSearch("");
                setChannel("");
              }}
              variant="ghost"
            >
              Tozalash
            </Button>
          ) : null}
        </FilterBar>

        <DataTable
          caption="Mijozlar ro'yxati"
          columns={columns}
          emptyDescription={
            hasFilters
              ? "Qidiruvga mos mijoz topilmadi. So‘zni qisqartirib yoki filtrni tozalab ko‘ring."
              : "Bu sahifada mijoz yozuvi yo'q."
          }
          emptyIcon={hasFilters ? "search" : "users"}
          emptyTitle={hasFilters ? "Mijoz topilmadi" : "Mijoz yo'q"}
          getRowKey={(customer) => customer.id}
          isLoading={pending}
          selectable={canDelete}
          selectedKeys={visibleSelection}
          onSelectionChange={setSelectedIds}
          selectionDisabled={(customer: Customer) =>
            Boolean(customer._count?.customerOrders)
          }
          rowActions={(customer) => (
            <RowAction
              icon="eye"
              label={`${customer.name} kartasini ochish`}
              onClick={() => setDetail(customer)}
            />
          )}
          rows={customers}
        />

        <Pagination
          count={customers.length}
          isLoading={pending}
          noun="mijoz"
          offset={offset}
          onOffsetChange={setOffset}
          pageSize={pageSize}
          hasMore={!pending && !error && Boolean(data?.hasMore)}
        />
      </Card>

      {stats ? (
        <DirectoryDisclosure className="rounded-mz-control border border-mz-border" title="Mijozlar statistikasi">
          <StatGrid>
            <InfoBox
              description="Butun baza bo'yicha"
              icon="users"
              label="Jami mijoz"
              tone="brand"
              value={`${stats.customers} ta`}
            />
            <InfoBox
              description="Butun baza bo'yicha"
              icon="globe"
              label="Online buyurtmalar"
              value={`${stats.onlineOrders} ta`}
            />
            <InfoBox
              description="To'lanmagan bonus qoldig'i"
              icon="wallet"
              label="Bonus majburiyati"
              tone="warning"
              value={formatMoney(stats.bonusLiability)}
            />
            <InfoBox
              /*
               * Bu son FAQAT joriy sahifadan hisoblanadi — serverda kanal
               * bo'yicha sanoq yo'q. Tavsif buni ochiq aytadi.
               */
              description="Faqat shu sahifadagi yozuvlar"
              icon="send"
              label="Telegram orqali"
              value={`${customers.filter((customer) => customer.telegramUserId).length} ta`}
            />
          </StatGrid>
        </DirectoryDisclosure>
      ) : null}

      <Modal
        description="Faqat ko'rish. Bu ma'lumotni admin panelidan o'zgartirib bo'lmaydi."
        isOpen={detail !== null}
        onClose={() => setDetail(null)}
        title={detail?.name ?? "Mijoz"}
      >
        {detail ? (
          <dl className="grid gap-2 text-sm">
            <DetailRow label="Telefon" value={detail.phone} />
            <DetailRow label="Email" value={detail.email ?? "Kiritilmagan"} />
            <DetailRow
              label="Kanal"
              value={detail.telegramUserId ? "Telegram" : "Sayt"}
            />
            {detail.telegramLinkedAt ? (
              <DetailRow
                label="Telegram bog'langan"
                value={formatDateTime(detail.telegramLinkedAt)}
              />
            ) : null}
            <DetailRow
              label="Buyurtmalar"
              value={`${detail._count?.customerOrders ?? 0} ta`}
            />
            <DetailRow
              label="Sevimlilar"
              value={`${detail._count?.favorites ?? 0} ta`}
            />
            <DetailRow
              label="Bonus qoldig'i"
              value={formatMoney(detail.bonusBalance)}
            />
            <DetailRow
              label="Ro'yxatdan o'tgan"
              value={formatDateTime(detail.createdAt)}
            />
          </dl>
        ) : null}
      </Modal>

      <Card>
        <DirectoryDisclosure title="Telefon maxfiyligi">
          <p className="text-[13px] text-mz-text-muted">
            Telefon raqamlari ataylab yashirilgan holda ko&apos;rsatiladi.
            Raqamni ochish — ongli harakat va u shaxsiy ma&apos;lumot
            hisoblanadi.
          </p>
        </DirectoryDisclosure>
      </Card>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-mz-border pb-2 last:border-0 last:pb-0">
      <dt className="text-[13px] font-semibold text-mz-text-muted">{label}</dt>
      <dd className="text-right text-mz-text">{value}</dd>
    </div>
  );
}
