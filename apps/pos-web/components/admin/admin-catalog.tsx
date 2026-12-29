"use client";

import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";

import { SearchInput } from "../ui/search-input";

import { CatalogCategoryIcon, type CatalogMiniCategory } from "@mazetto/ui";
import { Ellipsis, Image as ImageIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { formatMoney } from "../../lib/order-display";
import { useAdminResultId } from "../../lib/use-admin-result-id";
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
import { FormField, Select } from "../admin-ui/form";
import { Icon } from "../admin-ui/icon";
import { Modal } from "../admin-ui/modal";
import { useToast } from "../admin-ui/toast";
import { ProductQuickEdit, type QuickProduct } from "./product-quick-edit";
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
  updatedAt: string;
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
const catalogReturn = new Map<string, { id: string; scroll: number; at: number; keyboard: boolean }>();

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
  const result = useAdminResultId("productId");
  const canEdit = hasPermission(user, "MENU_EDIT");
  const canSelect = canEdit || hasPermission(user, "MENU_DELETE");
  const canCreate = hasPermission(user, "MENU_CREATE");
  const canArchive = hasPermission(user, "MENU_DELETE");
  const returnScope = user ? JSON.stringify([user.id, user.tenantId, user.membershipId, user.branchId, user.credentialVersion]) : "";
  const restoredCatalog = useRef(false);
  function rememberCatalogRow(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    if (!returnScope || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (catalogReturn.size >= 16) catalogReturn.delete(catalogReturn.keys().next().value!);
    catalogReturn.set(returnScope, { id, scroll: window.scrollY, at: Date.now(), keyboard: event.detail === 0 });
  }


  const [query, setQuery] = useSavedListState<string>("products.query", "");
  const [categoryId, setCategoryId] = useSavedListState<string>("products.categoryId", "ALL", "categoryId");
  const [miniCategoryId, setMiniCategoryId] = useSavedListState<string>("products.miniCategoryId", "");
  const [visibility, setVisibility] = useSavedListState<string>("products.visibility", "ALL");
  const [status, setStatus] = useSavedListState<string>("products.status", "ALL");
  const [selection, setSelection] = useState<{ key: string; ids: string[] }>({ key: "", ids: [] });
  const [productActions, setProductActions] = useState<Product | null>(null);
  const [bulkMode, setBulkMode] = useState<PendingAction["mode"] | "">("");
  const [bulkPending, setBulkPending] = useState<{ mode: PendingAction["mode"]; ids: string[]; versions: Record<string,string> } | null>(null);
  const [quickProducts, setQuickProducts] = useState<QuickProduct[] | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [mobilePageKey, setMobilePageKey] = useSavedListState<string>("products.mobilePageKey", "", undefined, "memory");
  const [mobilePageLimit, setMobilePageLimit] = useSavedListState<number>("products.mobilePageLimit", 24, undefined, "memory");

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
    const needle = normalizeMenuSearch(query);

    return products.filter((product) => {
      if (result.id) return product.id === result.id;
      const matchesSearch =
        matchesMenuSearch(menuSearchIndex(product), needle);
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
  }, [activeMiniCategoryId, categoryId, products, query, result.id, status, visibility]);

  useEffect(() => {
    if (!returnScope || !data || isLoading || restoredCatalog.current) return;
    const previous = catalogReturn.get(returnScope);
    if (!previous || Date.now() - previous.at > 30 * 60 * 1000) { restoredCatalog.current = true; return; }
    const target = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-mz-admin-product-link]"))
      .find((link) => link.dataset.mzAdminProductLink === previous.id && link.getClientRects().length > 0);
    if (!target) return;
    restoredCatalog.current = true;
    catalogReturn.delete(returnScope);
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: previous.scroll, behavior: "instant" });
      if (previous.keyboard) target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [returnScope, data, isLoading, filtered]);

  const isFiltered = Boolean(result.id) ||
    query.trim() !== "" ||
    categoryId !== "ALL" ||
    visibility !== "ALL" ||
    status !== "ALL";

  function resetFilters(): void {
    result.clear();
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
    if (!pending || !canArchive || isMutating) {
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

  const filterKey = JSON.stringify([query, categoryId, visibility, status, activeMiniCategoryId, result.id]);
  if (selection.key !== filterKey) {
    setSelection({ key: filterKey, ids: [] });
    setBulkMode("");
  }
  const visibleSelection = new Set(selection.key === filterKey ? selection.ids : []);
  const selectedProducts = filtered.filter((product) => visibleSelection.has(product.id));
  const selectedIds = selectedProducts.map((product) => product.id);
  const allSelected = filtered.length > 0 && selectedIds.length === filtered.length;
  const bulkEligible = bulkMode === "archive"
    ? selectedProducts.filter((product) => product.isAvailable)
    : bulkMode === "restore" ? selectedProducts.filter((product) => !product.isAvailable) : selectedProducts;

  function setSelectedIds(ids: string[]): void {
    setSelection({ key: filterKey, ids });
    if (!ids.length) setBulkMode("");
  }

  function planBulk(mode: PendingAction["mode"], items: Product[]) {
    if (items.some(item => !Number.isFinite(Date.parse(item.updatedAt)))) {
      showToast("Mahsulot versiyasi topilmadi. Ro‘yxatni yangilang.", "danger"); return;
    }
    setBulkPending({mode, ids: items.map(item => item.id), versions: Object.fromEntries(items.map(item => [item.id,item.updatedAt]))});
  }
  async function applyBulkAction(): Promise<void> {
    if (!bulkPending || isMutating || !canArchive) return;
    const { mode, ids, versions } = bulkPending;
    const succeeded: string[] = [];
    let firstError = "";
    setIsMutating(true);
    try {
      if (mode === "delete") {
        await apiFetch("/menu/products/bulk/permanent", {
          method: "DELETE",
          body: JSON.stringify({ ids, expectedVersions: versions }),
        });
        succeeded.push(...ids);
      } else {
        for (const id of ids) {
          const url = "/menu/products/" + encodeURIComponent(id);
          try {
            await apiFetch((mode === "restore" ? url + "/restore" : url) + "?expectedUpdatedAt=" + encodeURIComponent(versions[id] ?? ""), {
              method: mode === "restore" ? "PATCH" : "DELETE",
            });
            succeeded.push(id);
          } catch (caught) {
            if (caught instanceof SessionExpiredError) throw caught;
            firstError ||= caught instanceof Error ? caught.message : "Qayta urinib ko‘ring.";
          }
        }
      }
      if (firstError) {
        showToast(succeeded.length + " ta bajarildi, " + (ids.length - succeeded.length) + " ta bajarilmadi. " + firstError, "danger");
      } else {
        showToast(succeeded.length + " ta mahsulot " + (mode === "delete" ? "o‘chirildi." : mode === "archive" ? "menyudan olindi." : "menyuga qaytarildi."), "success");
      }
    } catch (caught) {
      if (!(caught instanceof SessionExpiredError)) {
        showToast(caught instanceof Error ? caught.message : "O‘zgartirib bo‘lmadi.", "danger");
      }
    } finally {
      setIsMutating(false);
      setBulkPending(null);
      if (succeeded.length > 0) {
        const affected = new Set(succeeded);
        setSelection((current) => ({ ...current, ids: current.ids.filter((id) => !affected.has(id)) }));
        setBulkMode("");
        load();
      }
    }
  }

  const columns: DataTableColumn<Product>[] = [
    {
      key: "product",
      header: "Mahsulot",
      primary: true,
      render: (product) => (
        <div className="min-w-0">
          <Link className="block truncate font-semibold text-mz-text hover:underline focus-visible:outline-2 focus-visible:outline-mz-info" href={`/admin/products/${encodeURIComponent(product.id)}`} data-mz-admin-product-link={product.id} onClick={(event) => rememberCatalogRow(event, product.id)} prefetch={false}>{product.name}</Link>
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
            <UiBadge tone={product.isAvailable ? "success" : "neutral"} withDot>
              {product.isAvailable ? "Menyuda" : "Arxivda"}
            </UiBadge>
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

  const mobileFilterKey = filterKey;
  const mobileLimit = mobilePageKey === mobileFilterKey ? mobilePageLimit : 24;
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
          {isFiltered ? (
            <Button onClick={resetFilters} size="sm" variant="ghost">
              Filtrni tozalash
            </Button>
          ) : null}
        </div>

        <div className="mz-mobile-compact-filters grid grid-cols-2 items-end gap-2 border-y border-mz-border bg-mz-surface-sunken p-2 md:grid-cols-4">
          <SearchInput
            aria-label="Mahsulotlarni qidirish"
            placeholder="Nomi yoki kodi"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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

        {canSelect && filtered.length ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-mz-border px-2 py-1">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-1 text-xs font-medium text-mz-text md:min-h-9">
              <input type="checkbox" className="size-4 accent-mz-info" checked={allSelected}
                disabled={isMutating}
                ref={(input) => { if (input) input.indeterminate = !allSelected && selectedIds.length > 0; }}
                onChange={() => setSelectedIds(allSelected ? [] : filtered.map((product) => product.id))} />
              Filtrdagi barchasini belgilash ({filtered.length})
            </label>
            {!desktop && filtered.length > mobileLimit ? <Button variant="ghost" size="sm" disabled={isMutating} onClick={() => setSelectedIds([...new Set([...selectedIds, ...filtered.slice(0,mobileLimit).map(product=>product.id)])])}>Ko‘rinayotgan {mobileLimit} tani belgilash</Button> : null}
            {selectedIds.length ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span role="status" className="text-xs text-mz-text-muted">{selectedIds.length} ta tanlandi</span>
                <Button size="sm" variant="ghost" disabled={isMutating} onClick={() => setSelectedIds([])}>Tanlovni bekor qilish</Button>
                {canEdit ? <Button size="sm" variant="secondary" disabled={isMutating || selectedProducts.some(product=>!Number.isFinite(Date.parse(product.updatedAt)))} onClick={() => setQuickProducts(selectedProducts.map(({id,name,sortOrder,isRecommended,updatedAt})=>({id,name,sortOrder,isRecommended,updatedAt})))}>Tanlanganlarni tahrirlash</Button> : null}
                {canArchive ? <>
                <Select aria-label="Tanlangan mahsulotlar uchun ommaviy amal" className="min-w-0 max-w-full"
                  onChange={(event) => {
                    const value = event.target.value;
                    setBulkMode(value === "archive" || value === "restore" ? value : "");
                  }} value={bulkMode}>
                  <option value="">Amalni tanlang</option>
                  <option value="archive" disabled={!selectedProducts.some((product) => product.isAvailable)}>Menyudan olish</option>
                  <option value="restore" disabled={!selectedProducts.some((product) => !product.isAvailable)}>Menyuga qaytarish</option>
                </Select>
                <Button size="sm" variant="secondary" disabled={!bulkMode || !bulkEligible.length || isMutating}
                  onClick={() => { if (bulkMode) planBulk(bulkMode, bulkEligible); }}>
                  Qo‘llash
                </Button>
                <details className="min-w-0">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-mz-control border border-mz-border px-2 text-sm font-semibold text-mz-text md:min-h-9">
                    Boshqa tanlov amallari
                  </summary>
                  <Button className="mt-1" disabled={isMutating} size="sm" variant="ghost"
                    onClick={() => planBulk("delete", selectedProducts)}>
                    {selectedIds.length} ta mahsulotni butunlay o‘chirish
                  </Button>
                </details></> : null}
              </div>
            ) : null}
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
                  <li className="relative min-w-0 rounded-mz-control border border-mz-border bg-mz-surface" data-mz-row-selected={visibleSelection.has(product.id) || undefined} data-admin-product-tile="true" key={product.id}>
                    <Link
                      aria-label={`${product.name} - ${canEdit ? "tahrirlash" : "ko‘rish"}`}
                      className="grid h-full min-w-0 content-start gap-1 rounded-mz-control px-2 pb-2 pt-2 hover:bg-mz-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mz-info"
                      href={`/admin/products/${encodeURIComponent(product.id)}`}
                      data-mz-admin-product-link={product.id}
                      onClick={(event) => rememberCatalogRow(event, product.id)}
                      prefetch={false}
                    >
                      <span className="relative grid h-14 w-full place-items-center overflow-hidden rounded-mz-control bg-mz-surface-sunken [&_img]:size-full [&_img]:object-cover">
                        {product.imageUrl ? <CatalogProductImage src={product.imageUrl} /> : (
                          <><ImageIcon aria-hidden="true" className="size-5 text-mz-text-muted" /><span className="sr-only">Rasmsiz</span></>
                        )}
                      </span>
                      <span className="truncate pt-0.5 text-sm font-semibold text-mz-text" title={product.name}>{product.name}</span>
                      <span className="min-w-0 break-words text-xs font-bold tabular-nums text-mz-text">{formatMoney(product.sellingPrice)}</span>
                      <span className="truncate text-[11px] text-mz-text-muted" title={`${product.category.name} · ${product.code}`}>{product.category.name} · {product.code}</span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1 pt-0.5">
                        <UiBadge tone={product.isAvailable ? "success" : "neutral"}>{product.isAvailable ? "Menyuda" : "Arxivda"}</UiBadge>
                        {product.isCombo ? <UiBadge tone="info">SET</UiBadge> : null}
                        {product.isRecommended ? <UiBadge tone="warning">Tavsiya</UiBadge> : null}
                        {product.catalogVisibility === "INTERNAL" || product.catalogVisibility === "LEGACY" ? (
                          <UiBadge tone="neutral">{catalogVisibilityLabel(product.catalogVisibility)}</UiBadge>
                        ) : null}
                      </span>
                    </Link>
                    {canSelect ? (
                      <>
                        <label className="absolute left-0 top-0 grid size-11 cursor-pointer place-items-center rounded-mz-control focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-mz-info">
                          <span className="relative grid size-6 place-items-center rounded border border-mz-border bg-mz-surface">
                            <input aria-label={`${product.name} - tanlash`} type="checkbox" className="size-3.5 accent-mz-info"
                              checked={visibleSelection.has(product.id)}
                              onChange={() => setSelectedIds(visibleSelection.has(product.id) ? selectedIds.filter((id) => id !== product.id) : [...selectedIds, product.id])} />
                          </span>
                        </label>
                        {canArchive ? <button aria-label={`${product.name} - amallar`} type="button"
                          className="absolute right-0 top-0 grid size-11 place-items-center rounded-mz-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mz-info"
                          onClick={() => setProductActions(product)}>
                          <span className="grid size-6 place-items-center rounded border border-mz-border bg-mz-surface text-mz-text">
                            <Ellipsis aria-hidden="true" className="size-4" />
                          </span>
                        </button> : null}
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
              {filtered.length > mobileLimit ? (
                <Button className="mt-2 w-full" variant="secondary" onClick={() => { setMobilePageKey(mobileFilterKey); setMobilePageLimit(mobileLimit + 24); }}>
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
          selectable={canSelect}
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
                data-mz-admin-product-link={product.id}
                onClick={(event) => rememberCatalogRow(event, product.id)}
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
                <Button aria-label={product.name + " — boshqa amallar"} onClick={() => setProductActions(product)} size="sm" variant="ghost">
                  <Ellipsis aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </>
          )}
        />
        </div>}
      </Card>

      <Modal
        isOpen={canArchive && productActions !== null}
        onClose={() => setProductActions(null)}
        title={productActions?.name ?? "Mahsulot amallari"}
      >
        {productActions ? (
          <div className="grid gap-3">
            <p className="break-words text-sm text-mz-text-muted">{catalogVisibilityLabel(productActions.catalogVisibility)} · {productActions.code}</p>
            <section aria-label="Menyudagi holat" className="grid gap-2 rounded-mz-card border border-mz-border p-3">
              <p className="text-sm text-mz-text">
                <span className="font-semibold">{productActions.isAvailable ? "Menyuda" : "Arxivda"}</span>
                <span className="ml-2 text-mz-text-muted">Keyin qaytarish mumkin.</span>
              </p>
              <Button variant="secondary" onClick={() => {
                setPending({ product: productActions, mode: productActions.isAvailable ? "archive" : "restore" });
                setProductActions(null);
              }}>{productActions.isAvailable ? "Menyudan olish" : "Menyuga qaytarish"}</Button>
            </section>
            <section aria-label="Qaytarib bo‘lmaydigan amal" className="grid gap-2 border-t border-mz-border pt-3">
              <p className="text-sm text-mz-text-muted">Mahsulotni o‘chirish menyudan vaqtincha olishdan farq qiladi.</p>
              <Button variant="ghost" className="text-mz-danger" onClick={() => {
                setPending({ product: productActions, mode: "delete" });
                setProductActions(null);
              }}>Butunlay o‘chirish</Button>
            </section>
          </div>
        ) : null}
      </Modal>

      {quickProducts && canEdit ? <ProductQuickEdit products={quickProducts} onClose={() => { setQuickProducts(null); void load(); }} onSaved={ids => { setSelection(current=>({...current,ids:current.ids.filter(id=>!ids.includes(id))})); void load(); }} /> : null}

      <Modal
        description={bulkPending?.mode === "delete"
          ? "Mahsulotlar va ularning katalog sozlamalari butunlay o‘chadi. Eski buyurtmalar tarixi saqlanadi. Bu amalni qaytarib bo‘lmaydi."
          : "Faqat tasdiqlash uchun ko‘rsatilgan mahsulotlar o‘zgaradi. Buyurtmalar tarixi saqlanadi."}
        dismissOnBackdrop={!isMutating}
        footer={(
          <>
            <Button disabled={isMutating} onClick={() => setBulkPending(null)} variant="ghost">Bekor qilish</Button>
            <Button isLoading={isMutating} data-form-error-trigger onClick={() => void applyBulkAction()} variant={bulkPending?.mode === "delete" ? "danger" : "primary"}>
              {bulkPending?.mode === "delete" ? "Butunlay o‘chirish" : bulkPending?.mode === "archive" ? "Menyudan olish" : "Menyuga qaytarish"}
            </Button>
          </>
        )}
        isOpen={bulkPending !== null}
        onClose={() => { if (!isMutating) setBulkPending(null); }}
        title={bulkPending ? bulkPending.ids.length + " ta mahsulot " + (bulkPending.mode === "delete" ? "butunlay o‘chirilsinmi?" : bulkPending.mode === "archive" ? "menyudan olinsinmi?" : "menyuga qaytarilsinmi?") : "Tasdiqlash"}
      />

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
            <Button disabled={isMutating} onClick={() => setPending(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isMutating}
              data-form-error-trigger onClick={() => void confirmPending()}
              variant={
                pending?.mode === "delete" ? "danger" : "primary"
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
        isOpen={canArchive && pending !== null}
        dismissOnBackdrop={!isMutating}
        onClose={() => { if (!isMutating) setPending(null); }}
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
