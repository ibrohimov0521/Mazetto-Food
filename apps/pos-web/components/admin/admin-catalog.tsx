"use client";

import { CatalogCategoryIcon, type CatalogMiniCategory } from "@mazetto/ui";
import { Image as ImageIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { formatMoney } from "../../lib/order-display";
import { useApiResource } from "../../lib/use-api-resource";
import { useSavedListState } from "../../lib/use-saved-list-state";
import { useAuth } from "../auth/auth-provider";
import { CatalogProductImage } from "../catalog-product-image";
import { Badge as UiBadge } from "../admin-ui/badge";
import { Button, ButtonLink } from "../admin-ui/button";
import { Card } from "../admin-ui/card";
import {
  DataTable,
  RowAction,
  type DataTableColumn,
} from "../admin-ui/data-table";
import { EmptyState, ErrorState, SkeletonRows } from "../admin-ui/feedback";
import { FormField, Select, TextInput } from "../admin-ui/form";
import { Icon } from "../admin-ui/icon";
import { Modal } from "../admin-ui/modal";
import { useToast } from "../admin-ui/toast";
import { catalogVisibilityLabel } from "./people-branch-labels";

/*
 * Mahsulotlar katalogi.
 *
 * ILGARI bu ekran FAQAT O'QIYDIGAN jadval edi: bitta mutatsiya ham yo'q edi,
 * ya'ni 74 mahsulotdan bittasini menyudan olib qo'yish uchun ham tahrirlash
 * sahifasini ochib, formani to'liq saqlash kerak bo'lardi. Backend'da esa
 * `DELETE /menu/products/:id` (arxivlash — `isAvailable: false`) va
 * `PATCH /menu/products/:id { isActive }` (qayta yoqish) allaqachon bor.
 * Endi ikkisi ham qator amali sifatida ishlatiladi.
 *
 * `catalogVisibility` ATAYLAB o'zgartirilmaydi: u bazadagi maydon emas,
 * `menu.service.getCatalogVisibility` mahsulot kodidan hisoblaydi. Shuning
 * uchun u faqat filtr va nishon — tugma emas.
 */

type CatalogVisibility = "CANONICAL" | "CUSTOM" | "LEGACY" | "INTERNAL";

type Category = {
  id: string;
  code: string;
  name: string;
  isActive?: boolean;
  sortOrder: number;
  miniCategories?: CatalogMiniCategory[];
};

type ProductVariant = {
  id?: string;
  name: string;
  sellingPrice: string;
  costPrice?: string | null;
  isDefault: boolean;
};

type Product = {
  id: string;
  categoryId: string;
  miniCategoryId?: string | null;
  code: string;
  name: string;
  imageUrl?: string | null;
  sellingPrice: string;
  isAvailable: boolean;
  isRecommended: boolean;
  isCombo: boolean;
  sortOrder: number;
  catalogVisibility: CatalogVisibility;
  category: { id: string; code: string; name: string };
  variants: ProductVariant[];
};

type PendingAction = {
  product: Product;
  mode: "archive" | "restore" | "delete";
};

const desktopCatalogQuery = "(min-width: 48rem)";

function subscribeCatalogWidth(callback: () => void) {
  const media = window.matchMedia(desktopCatalogQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function isDesktopCatalog() {
  return window.matchMedia(desktopCatalogQuery).matches;
}

export function AdminProductsPage() {
  const desktop = useSyncExternalStore(subscribeCatalogWidth, isDesktopCatalog, () => true);
  const { user } = useAuth();
  const { showToast } = useToast();
  const canEdit = hasPermission(user, "MENU_EDIT");
  const canCreate = hasPermission(user, "MENU_CREATE");
  const canArchive = hasPermission(user, "MENU_DELETE");

  const [query, setQuery] = useSavedListState<string>("products.query", "");
  const [categoryId, setCategoryId] = useSavedListState<string>("products.categoryId", "ALL", "categoryId");
  const [miniCategoryId, setMiniCategoryId] = useSavedListState<string>("products.miniCategoryId", "");
  const [visibility, setVisibility] = useSavedListState<string>("products.visibility", "ALL");
  const [status, setStatus] = useSavedListState<string>("products.status", "ALL");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const [mobilePage, setMobilePage] = useState({ key: "", limit: 24 });

  const [pending, setPending] = useState<PendingAction | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource(
    async () => {
      const [products, categories] = await Promise.all([
        apiFetch<Product[]>("/menu/products?includeInactive=true"),
        apiFetch<Category[]>("/menu/categories?includeInactive=true"),
      ]);

      return { products, categories };
    },
    [],
    "Mahsulotlar ro'yxatini yuklab bo'lmadi.",
  );

  const products = data?.products ?? [];
  const categories = data?.categories ?? [];
  const miniCategories = categories.find((category) => category.id === categoryId)?.miniCategories;
  const activeMiniCategoryId = miniCategories?.some((item) => item.id === miniCategoryId) ? miniCategoryId : "";

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return products.filter((product) => {
      const matchesSearch =
        !needle ||
        product.name.toLowerCase().includes(needle) ||
        product.code.toLowerCase().includes(needle);
      const matchesCategory =
        categoryId === "ALL" || product.categoryId === categoryId;
      const matchesVisibility =
        visibility === "ALL" || product.catalogVisibility === visibility;
      const matchesStatus =
        status === "ALL" ||
        (status === "ACTIVE" ? product.isAvailable : !product.isAvailable);

      return (
        matchesSearch && matchesCategory && matchesVisibility && matchesStatus &&
        (!activeMiniCategoryId || product.miniCategoryId === activeMiniCategoryId)
      );
    });
  }, [activeMiniCategoryId, categoryId, products, query, status, visibility]);

  const isFiltered =
    query.trim() !== "" ||
    categoryId !== "ALL" ||
    visibility !== "ALL" ||
    status !== "ALL";

  function resetFilters(): void {
    setQuery("");
    setCategoryId("ALL");
    setMiniCategoryId("");
    setVisibility("ALL");
    setStatus("ALL");
  }

  /*
   * Arxivlash va qaytarish alohida DELETE/PATCH amallari bilan bajariladi.
   * Ikkisi ham MIJOZ SAYTIDA darhol ko'rinadi, shuning uchun ikkisi ham
   * tasdiqlash oynasidan o'tadi.
   */
  async function confirmPending(): Promise<void> {
    if (!pending) {
      return;
    }

    setIsMutating(true);

    try {
      if (pending.mode === "archive") {
        await apiFetch(`/menu/products/${pending.product.id}`, {
          method: "DELETE",
        });
        showToast(`${pending.product.name} menyudan olindi.`, "success");
      } else if (pending.mode === "delete") {
        await apiFetch(`/menu/products/${pending.product.id}/permanent`, {
          method: "DELETE",
        });
        showToast(`${pending.product.name} butunlay o'chirildi.`, "success");
      } else {
        await apiFetch(`/menu/products/${pending.product.id}/restore`, {
          method: "PATCH",
        });
        showToast(`${pending.product.name} menyuga qaytarildi.`, "success");
      }

      setPending(null);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "O'zgartirib bo'lmadi.",
        "danger",
      );
    } finally {
      setIsMutating(false);
    }
  }

  async function permanentlyDeleteSelected(): Promise<void> {
    const selected = products.filter((product) =>
      selectedIds.includes(product.id),
    );
    if (!selected.length) return;
    if (
      !window.confirm(
        `${selected.length} ta mahsulotni bazadan butunlay o'chirishni tasdiqlaysizmi?`,
      )
    )
      return;
    try {
      await apiFetch("/menu/products/bulk/permanent", {
        method: "DELETE",
        body: JSON.stringify({ ids: selected.map((product) => product.id) }),
      });
      setSelectedIds([]);
      showToast(`${selected.length} ta mahsulot o'chirildi.`, "success");
      load();
    } catch (caught) {
      showToast(
        caught instanceof Error
          ? caught.message
          : "Tanlangan mahsulotlarni o'chirib bo'lmadi.",
        "danger",
      );
    }
  }

  const columns: DataTableColumn<Product>[] = [
    {
      key: "product",
      header: "Mahsulot",
      primary: true,
      render: (product) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-mz-text">{product.name}</p>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="max-w-full truncate text-xs text-mz-text-muted">
              {product.code}
            </span>
            <UiBadge
              tone={
                product.catalogVisibility === "CANONICAL"
                  ? "success"
                  : product.catalogVisibility === "CUSTOM"
                    ? "success"
                    : product.catalogVisibility === "LEGACY"
                      ? "warning"
                      : "neutral"
              }
            >
              {catalogVisibilityLabel(product.catalogVisibility)}
            </UiBadge>
            {product.isCombo ? <UiBadge tone="info">SET</UiBadge> : null}
            {!product.isAvailable ? (
              <UiBadge tone="neutral" withDot>
                Arxivda
              </UiBadge>
            ) : null}
            {product.isRecommended ? (
              <UiBadge tone="warning">Tavsiya</UiBadge>
            ) : null}
            {!product.imageUrl ? (
              <UiBadge tone="neutral">Rasmsiz</UiBadge>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "category",
      header: "Kategoriya",
      render: (product) => (
        <span className="inline-flex items-center gap-2">
          <CatalogCategoryIcon code={product.category.code} className="shrink-0" />
          {product.category.name}
        </span>
      ),
    },
    {
      key: "variants",
      header: "Variant",
      hideOnMobile: true,
      render: (product) => `${product.variants.length || 1} ta`,
    },
    {
      key: "price",
      header: "Narx",
      align: "right",
      render: (product) => (
        <span className="font-semibold text-mz-text">
          {formatMoney(product.sellingPrice)}
        </span>
      ),
    },
  ];

  const mobileFilterKey = JSON.stringify([query, categoryId, visibility, status, activeMiniCategoryId]);
  const mobileLimit = mobilePage.key === mobileFilterKey ? mobilePage.limit : 24;
  const secondaryFilterCount = Number(visibility !== "ALL") + Number(status !== "ALL");
  const emptyAction = isFiltered ? (
    <Button onClick={resetFilters} variant="ghost">Filtrni tozalash</Button>
  ) : canCreate ? (
    <ButtonLink href="/admin/products/new" variant="ghost">Yangi mahsulot qo&apos;shish</ButtonLink>
  ) : undefined;
  const emptyDescription = isFiltered ? "Qidiruv yoki filtrni o'zgartirib ko'ring." : "Katalog hozircha bo'sh.";
  const emptyTitle = isFiltered ? "Mos mahsulot topilmadi" : "Mahsulot yo'q";

  return (
    <div className="grid min-w-0 gap-3" data-admin-catalog="true">
      {error ? <ErrorState message={error} onRetry={() => load()} /> : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-sm text-mz-text-muted">
          <p aria-live="polite">
            {isLoading ? "Yuklanmoqda…" : filtered.length + " / " + products.length + " ta mahsulot"}
          </p>
          {selectedIds.length ? (
            <Button
              onClick={() => void permanentlyDeleteSelected()}
              size="sm"
              variant="danger"
            >
              {selectedIds.length} ta tanlanganini o'chirish
            </Button>
          ) : isFiltered ? (
            <Button onClick={resetFilters} size="sm" variant="ghost">
              Filtrni tozalash
            </Button>
          ) : null}
        </div>

        <div className="mz-mobile-compact-filters grid grid-cols-2 items-end gap-2 border-y border-mz-border bg-mz-surface-sunken p-2 md:grid-cols-4">
          <FormField label="Qidiruv">
            {(props) => (
              <TextInput
                {...props}
                placeholder="Nomi yoki kodi"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
          </FormField>
          <FormField label="Kategoriya">
            {(props) => (
              <Select
                {...props}
                value={categoryId}
                onChange={(event) => { setCategoryId(event.target.value); setMiniCategoryId(""); }}
              >
                <option value="ALL">Barchasi</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <Button
            aria-controls="catalog-extra-filters" aria-expanded={showFilters}
            className="col-span-2 min-h-11 justify-self-start md:hidden"
            onClick={() => setShowFilters((current) => !current)} size="sm" variant="ghost"
          >
            <Icon name="filter" className="size-4" />
            {showFilters ? "Qo‘shimcha filtrlarni yopish" : "Qo‘shimcha filtrlar"}
            {secondaryFilterCount ? ` (${secondaryFilterCount})` : ""}
          </Button>
          <div id="catalog-extra-filters" className={`${showFilters ? "contents" : "hidden md:contents"}`}>
          <FormField label="Katalog ko'rinishi">
            {(props) => (
              <Select
                {...props}
                value={visibility}
                onChange={(event) => setVisibility(event.target.value)}
              >
                <option value="ALL">Barchasi</option>
                <option value="CANONICAL">Ommaviy menyu</option>
                <option value="CUSTOM">Qo&apos;shilgan ommaviy</option>
                <option value="LEGACY">Arxiv</option>
                <option value="INTERNAL">Faqat ichki</option>
              </Select>
            )}
          </FormField>
          <FormField label="Holat">
            {(props) => (
              <Select
                {...props}
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="ALL">Barchasi</option>
                <option value="ACTIVE">Menyuda</option>
                <option value="ARCHIVED">Arxivda</option>
              </Select>
            )}
          </FormField>
          </div>
        </div>

        {miniCategories?.length ? (
          <div className="flex min-w-0 gap-2 overflow-x-auto border-b border-mz-border px-3 py-2"
            role="group" aria-label="Ichimlik turlari">
            <Button className="shrink-0" size="sm" variant={activeMiniCategoryId ? "ghost" : "primary"}
              aria-pressed={!activeMiniCategoryId} onClick={() => setMiniCategoryId("")}>Barchasi</Button>
            {miniCategories.map((item) => (
              <Button key={item.id} className="shrink-0 whitespace-nowrap" size="sm"
                variant={activeMiniCategoryId === item.id ? "primary" : "ghost"}
                aria-pressed={activeMiniCategoryId === item.id} onClick={() => setMiniCategoryId(item.id)}>
                <CatalogCategoryIcon code={item.icon} className="size-4" />
                {item.name}
              </Button>
            ))}
          </div>
        ) : null}

        {!desktop ? <section aria-label="Mahsulotlar ro‘yxati" className="p-2 md:hidden">
          {isLoading && !data ? <SkeletonRows rows={4} /> : filtered.length === 0 ? (
            <EmptyState title={emptyTitle} description={emptyDescription} icon={isFiltered ? "search" : "inbox"}
              {...(emptyAction ? { action: emptyAction } : {})} />
          ) : (
            <>
              <ul className="grid grid-cols-2 gap-2" data-admin-catalog-grid="true">
                {filtered.slice(0, mobileLimit).map((product) => (
                  <li className="flex min-w-0 flex-col overflow-hidden rounded-mz-control border border-mz-border bg-mz-surface" data-admin-product-tile="true" key={product.id}>
                    <Link
                      aria-label={`${product.name} — ${canEdit ? "tahrirlash" : "ko‘rish"}`}
                      className="flex min-w-0 flex-1 flex-col gap-1.5 p-2 hover:bg-mz-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mz-info"
                      href={`/admin/products/${encodeURIComponent(product.id)}`}
                      prefetch={false}
                    >
                      <span className="relative grid h-14 w-full place-items-center overflow-hidden rounded-mz-control bg-mz-surface-sunken [&_img]:h-full [&_img]:w-full [&_img]:object-contain">
                        {product.imageUrl ? <CatalogProductImage src={product.imageUrl} /> : (
                          <><ImageIcon aria-hidden="true" className="size-5 text-mz-text-muted" /><span className="sr-only">Rasmsiz</span></>
                        )}
                      </span>
                      <span className="line-clamp-2 break-words text-sm font-semibold text-mz-text" title={product.name}>{product.name}</span>
                      <span className="mt-auto min-w-0 break-words text-sm font-bold tabular-nums text-mz-text">{formatMoney(product.sellingPrice)}</span>
                      <span className="truncate text-xs text-mz-text-muted" title={`${product.category.name} · ${product.code}`}>{product.category.name} · {product.code}</span>
                    </Link>
                    <div className="flex min-w-0 flex-wrap items-center gap-1 px-2 pb-2">
                      <UiBadge tone={product.isAvailable ? "success" : "neutral"}>{product.isAvailable ? "Menyuda" : "Arxivda"}</UiBadge>
                      {product.isCombo ? <UiBadge tone="info">SET</UiBadge> : null}
                      {product.catalogVisibility !== "CANONICAL" ? <UiBadge tone="neutral">{catalogVisibilityLabel(product.catalogVisibility)}</UiBadge> : null}
                      {product.isRecommended ? <UiBadge tone="warning">Tavsiya</UiBadge> : null}
                    </div>
                    {canArchive ? (
                      <div className="grid grid-cols-3 items-center border-t border-mz-border text-mz-text-muted">
                        <label className="grid min-h-11 min-w-0 place-items-center hover:bg-mz-surface-sunken">
                          <input aria-label={`${product.name} — tanlash`} type="checkbox"
                            checked={selectedIds.includes(product.id)}
                            onChange={() => setSelectedIds((current) => current.includes(product.id) ? current.filter((id) => id !== product.id) : [...current, product.id])}
                          />
                        </label>
                        <button aria-label={`${product.name} — ${product.isAvailable ? "menyudan vaqtincha olib qo‘yish" : "menyuga qaytarish"}`} type="button"
                          className="grid min-h-11 min-w-0 place-items-center border-x border-mz-border hover:bg-mz-surface-sunken"
                          onClick={() => setPending({ product, mode: product.isAvailable ? "archive" : "restore" })}
                        ><Icon name={product.isAvailable ? "eye" : "check"} className="size-4" /></button>
                        <button aria-label={`${product.name} — butunlay o‘chirish`} type="button"
                          className="grid min-h-11 min-w-0 place-items-center text-mz-danger hover:bg-mz-danger-bg"
                          onClick={() => setPending({ product, mode: "delete" })}
                        ><Icon name="trash" className="size-4" /></button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {filtered.length > mobileLimit ? (
                <Button className="mt-2 w-full" variant="secondary" onClick={() => setMobilePage({ key: mobileFilterKey, limit: mobileLimit + 24 })}>
                  Yana ko‘rsatish ({Math.min(filtered.length - mobileLimit, 24)} ta)
                </Button>
              ) : null}
            </>
          )}
        </section> :
        <div className="hidden md:block [&_td]:py-2 [&_th]:py-2" data-admin-catalog-table="true">
        <DataTable
          caption="Mahsulotlar ro'yxati"
          columns={columns}
          {...(emptyAction ? { emptyAction } : {})}
          emptyDescription={emptyDescription}
          emptyIcon={isFiltered ? "search" : "inbox"}
          emptyTitle={emptyTitle}
          getRowKey={(product) => product.id}
          isLoading={isLoading && !data}
          rows={filtered}
          selectable={canArchive}
          selectedKeys={selectedIds}
          onSelectionChange={setSelectedIds}
          rowActions={(product: Product) => (
            <>
              {/*
                      Tahrirlash `ButtonLink` (next/link) bilan: `RowAction`
                      ning `href` varianti oddiy `<a>` chiqaradi, ya'ni
                      butun sahifa qayta yuklanadi. Balandlik `sm` — qator
                      amali ikonkalari bilan bir xil 36px.
                    */}
              <ButtonLink
                href={`/admin/products/${product.id}`}
                size="sm"
                variant="ghost"
              >
                {canEdit ? "Tahrir" : "Ko'rish"}
              </ButtonLink>
              {canArchive ? (
                product.isAvailable ? (
                  <RowAction
                    icon="eye"
                    label={product.name + " — menyudan vaqtincha olib qo'yish"}
                    onClick={() => setPending({ product, mode: "archive" })}
                  />
                ) : (
                  <RowAction
                    icon="check"
                    label={`${product.name} — menyuga qaytarish`}
                    onClick={() => setPending({ product, mode: "restore" })}
                  />
                )
              ) : null}
              {canArchive ? (
                <RowAction
                  icon="trash"
                  label={`${product.name} — butunlay o'chirish`}
                  onClick={() => setPending({ product, mode: "delete" })}
                  tone="danger"
                />
              ) : null}
            </>
          )}
        />
        </div>}
      </Card>

      <Modal
        description={
          pending?.mode === "archive"
            ? "Mahsulot o'chirilmaydi — menyudan chiqadi va mijoz saytida ko'rinmay qoladi. Buyurtma tarixi saqlanadi, keyin qaytarish mumkin."
            : pending?.mode === "delete"
              ? "Mahsulot katalogdan butunlay o'chadi. Eski buyurtma va cheklarda nomi, varianti, miqdori va narxi saqlanadi. Variantlar, narx tarixi, retsept, filial sozlamalari va sevimli bog'lanishlar o'chadi; faol savatdagi qatorlar olib tashlanadi. Reklama va setlardagi bevosita mahsulot bog'lanishi uziladi, set tarkibidagi matn esa saqlanishi mumkin. Bu amalni paneldan qaytarib bo'lmaydi."
              : "Mahsulot menyuga qaytadi va mijoz saytida darhol ko'rinadi."
        }
        footer={
          <>
            <Button onClick={() => setPending(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isMutating}
              onClick={() => void confirmPending()}
              variant={
                pending?.mode === "archive" || pending?.mode === "delete"
                  ? "danger"
                  : "primary"
              }
            >
              {pending?.mode === "archive"
                ? "Menyudan olish"
                : pending?.mode === "delete"
                  ? "Butunlay o'chirish"
                  : "Menyuga qaytarish"}
            </Button>
          </>
        }
        isOpen={pending !== null}
        onClose={() => setPending(null)}
        title={
          pending
            ? pending.mode === "archive"
              ? `${pending.product.name} menyudan olinsinmi?`
              : pending.mode === "delete"
                ? `${pending.product.name} butunlay o'chirilsinmi?`
                : `${pending.product.name} qaytarilsinmi?`
            : "Tasdiqlash"
        }
      />
    </div>
  );
}
