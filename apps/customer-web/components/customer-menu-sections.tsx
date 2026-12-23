"use client";

import { SearchFrame } from "@/components/shared-search-frame";
import { storefrontProductNoun } from "@/lib/storefront-format.mjs";
import { CatalogCategoryIcon } from "../../../packages/ui/src/catalog-category-icon";
import { useLocale, useTranslations } from "next-intl";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useHorizontalDrag } from "@/lib/use-horizontal-drag";
import { ProductCard } from "./product-card";
import { MotionDiv, pageMotion } from "./motion-primitives";
import { apiFetch } from "../lib/api";
import { scheduleCatalogRefresh } from "../lib/catalog-refresh.mjs";
import { displayCategory, displayProducts } from "../lib/customer-display";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import type { Category, Product } from "../lib/types";
import { matchesMenuSearch, menuLocationParams, menuSearchIndex, normalizeMenuSearch, readMenuLocation } from "../lib/menu-discovery.mjs";

const PRODUCT_BATCH_SIZE = 10;

export function CustomerMenuSections({
  compactTop = false,
  intro = true,
  title,
  initial,
  initialLocation,
}: {
  compactTop?: boolean;
  intro?: boolean;
  title?: string;
  initial?: { categories: Category[]; products: Product[]; checkedAt?: number | null };
  initialLocation?: ReturnType<typeof readMenuLocation>;
}) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const drag = useHorizontalDrag();
  const miniDrag = useHorizontalDrag();
  const displayTitle =
    title === undefined ? t("menyu_e4bc6451") : localizeCustomerCopy(title, locale);
  const [categories, setCategories] = useState<Category[]>(() => sortSetsFirst((initial?.categories ?? []).map((category) => displayCategory(category, locale))));
  const [products, setProducts] = useState<Product[]>(() => displayProducts(initial?.products ?? [], locale));
  const [activeCategoryId, setActiveCategoryId] = useState<string>("");
  const [miniFilter, setMiniFilter] = useState<{ categoryId: string; id: string } | null>(null);
  const [scrollRequest, setScrollRequest] = useState<{ id: string; productId?: string } | null>(null);
  const miniCategories = categories.find((category) => category.id === activeCategoryId)?.miniCategories;
  const activeMiniId = miniFilter?.categoryId === activeCategoryId ? miniFilter.id : "";
  const [query, setQuery] = useState(initialLocation?.query ?? "");
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [startLocation, setStartLocation] = useState<ReturnType<typeof readMenuLocation> | null>(initialLocation ?? null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const tabScrollerRef = useRef<HTMLDivElement | null>(null);
  const categoryNavRef = useRef<HTMLDivElement | null>(null);
  const miniNavRef = useRef<HTMLDivElement | null>(null);
  const catalogRef = useRef<HTMLDivElement | null>(null);
  const initialCategoryHandledRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchInitializedRef = useRef(false);
  const [searchReady, setSearchReady] = useState(false);

  // The SSR search field is usable before JavaScript finishes hydrating.
  // Read its browser-owned value once before applying URL state. An early
  // user edit (including deleting a prefilled query) must not be cleared.
  useLayoutEffect(() => {
    if (searchInitializedRef.current) return;
    searchInitializedRef.current = true;
    const location = intro ? readMenuLocation(new URLSearchParams(window.location.search)) : null;
    const serverQuery = initialLocation?.query ?? "";
    const field = searchInputRef.current;
    const liveValue = field?.value ?? serverQuery;
    const value = liveValue !== serverQuery ? liveValue : (location?.query ?? serverQuery);
    if (field && field.value !== value) field.value = value;
    if (intro && liveValue !== serverQuery) writeMenuSearchLocation(value);
    if (location) setStartLocation(readMenuLocation(new URLSearchParams(window.location.search)));
    setQuery(value.slice(0, 100));
    setSearchReady(true);
  }, [intro, initialLocation]);

  const load = useCallback(async () => {
    if (!initial) setLoading(true);
    setError(null);
    try {
      const [nextCategories, nextProducts] = await Promise.all([
        apiFetch<Category[]>("/customer/menu/categories"),
        apiFetch<Product[]>("/customer/menu/products"),
      ]);
      const localizedCategories = sortSetsFirst(nextCategories.map((category) => displayCategory(category, locale)));
      setCategories(localizedCategories);
      setProducts(displayProducts(nextProducts, locale));
      setActiveCategoryId((current) => current || localizedCategories[0]?.id || "");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Menyuni yuklab bo'lmadi.");
    } finally {
      setLoading(false);
    }
  }, [initial, locale]);

  useEffect(() => {
    if (!initial) {
      void load();
      return;
    }

    return scheduleCatalogRefresh(initial.checkedAt, () => void load());
  }, [initial, load]);

  const normalizedQuery = normalizeMenuSearch(query);
  const indexedProducts = useMemo(
    () => products.map((product) => ({ product, index: menuSearchIndex(product) })),
    [products],
  );
  const menuSections = useMemo(() => {
    const grouped = new Map<string, Product[]>();
    for (const { product, index } of indexedProducts) {
      if (!matchesMenuSearch(index, normalizedQuery)) continue;
      let bucket = grouped.get(product.categoryId);
      if (!bucket) grouped.set(product.categoryId, bucket = []);
      bucket.push(product);
    }
    return categories
      .map((category) => ({ category, products: grouped.get(category.id) ?? [] }))
      .filter((section) => !normalizedQuery || section.products.length);
  }, [categories, indexedProducts, normalizedQuery]);

  useEffect(() => {
    if (!menuSections.length) {
      return;
    }

    if (!activeCategoryId || !menuSections.some((section) => section.category.id === activeCategoryId)) {
      setActiveCategoryId(menuSections[0]?.category.id ?? "");
    }
  }, [activeCategoryId, menuSections]);

  const scrollToCategory = useCallback((id: string) => {
    setMiniFilter((filter) => filter?.categoryId === id ? filter : null);
    setActiveCategoryId(id);
    setScrollRequest({ id });
  }, []);

  useEffect(() => {
    if (!intro || !startLocation || initialCategoryHandledRef.current || loading || !menuSections.length) {
      return;
    }

    const { categoryId, productId, miniCategoryId } = startLocation;
    const section = menuSections.find((item) => item.category.id === categoryId);
    if (!section) {
      initialCategoryHandledRef.current = true;
      return;
    }

    const miniId = section.category.miniCategories?.some((item) => item.id === miniCategoryId)
      ? miniCategoryId
      : "";
    const visible = miniId
      ? section.products.filter((product) => product.miniCategoryId === miniId)
      : section.products;
    const index = visible.findIndex((product) => product.id === productId);
    const frame = window.requestAnimationFrame(() => {
      initialCategoryHandledRef.current = true;
      if (miniId) setMiniFilter({ categoryId, id: miniId });
      if (intro && index >= PRODUCT_BATCH_SIZE) {
        setLimits((current) => ({
          ...current,
          [categoryId]: Math.ceil((index + 1) / PRODUCT_BATCH_SIZE) * PRODUCT_BATCH_SIZE,
        }));
      }
      setActiveCategoryId(categoryId);
      setScrollRequest(index >= 0 ? { id: categoryId, productId } : { id: categoryId });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [intro, loading, menuSections, startLocation]);

  useLayoutEffect(() => {
    if (!scrollRequest) return;
    const section = sectionRefs.current.get(scrollRequest.id);
    const target = (scrollRequest.productId
      ? document.getElementById(`menu-product-${scrollRequest.productId}`)
      : null) ?? section;
    const nav = categoryNavRef.current;
    if (!target || !nav) return;

    const miniNav = miniNavRef.current;
    const miniOffset = miniNav?.getAttribute("aria-hidden") === "false" ? miniNav.offsetHeight : 0;
    const offset = menuNavOffset(nav) + miniOffset;
    const top = target.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ behavior: "instant", top: Math.max(0, top) });
  }, [scrollRequest]);

  useEffect(() => {
    const nav = categoryNavRef.current;
    if (!nav || !menuSections.length) return;

    let frame = 0;
    const scheduleHighlight = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        // The mini row keeps its height while hidden, so the boundary stays fixed.
        const boundary = menuNavOffset(nav) + (miniNavRef.current?.offsetHeight ?? 0);
        const pageBottom = window.scrollY + window.innerHeight;
        const atEnd = window.scrollY > 0 && pageBottom >= document.documentElement.scrollHeight - 2;
        const current = (atEnd ? undefined : menuSections.find(({ category }) => {
          const section = sectionRefs.current.get(category.id);
          return section && section.getBoundingClientRect().bottom > boundary;
        })) ?? menuSections[menuSections.length - 1];
        if (current) setActiveCategoryId(current.category.id);
      });
    };

    const resizeObserver = new ResizeObserver(scheduleHighlight);
    resizeObserver.observe(nav);
    if (catalogRef.current) resizeObserver.observe(catalogRef.current);
    window.addEventListener("scroll", scheduleHighlight, { passive: true });
    window.addEventListener("resize", scheduleHighlight);
    scheduleHighlight();
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("scroll", scheduleHighlight);
      window.removeEventListener("resize", scheduleHighlight);
      window.cancelAnimationFrame(frame);
    };
  }, [menuSections]);

  useEffect(() => {
    const scroller = tabScrollerRef.current;
    const tab = tabRefs.current.get(activeCategoryId);

    if (!activeCategoryId || !scroller || !tab) {
      return;
    }

    const tabRect = tab.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    if (tabRect.left >= scrollerRect.left && tabRect.right <= scrollerRect.right) return;
    const nextLeft = scroller.scrollLeft + tabRect.left - scrollerRect.left - (scroller.clientWidth - tab.clientWidth) / 2;
    scroller.scrollTo({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      left: Math.max(0, nextLeft),
    });
  }, [activeCategoryId]);

  const setSectionRef = useCallback((id: string, element: HTMLElement | null) => {
    if (element) {
      sectionRefs.current.set(id, element);
    } else {
      sectionRefs.current.delete(id);
    }
  }, []);

  const setTabRef = useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) {
      tabRefs.current.set(id, element);
    } else {
      tabRefs.current.delete(id);
    }
  }, []);

  function changeSearch(value: string) {
    if (searchInputRef.current && searchInputRef.current.value !== value) searchInputRef.current.value = value;
    setQuery(value);
    if (!intro) return;
    writeMenuSearchLocation(value);
  }

  function clearSearch() {
    changeSearch("");
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  function selectMiniCategory(id: string) {
    setMiniFilter(id ? { categoryId: activeCategoryId, id } : null);
    setScrollRequest({ id: activeCategoryId });
  }

  return (
    <div className={`mf-page-gutter w-full pb-8 ${compactTop ? "pt-1" : "pt-3 md:pt-5"}`}>
      {intro ? (
        <MotionDiv {...pageMotion} className="mf-menu-intro mf-counter-menu-head px-4 pb-4 pt-3 sm:p-5">
          <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,360px)] lg:items-end">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[color:var(--mf-ink-accent)]">{t("mazetto_food_menyusi_74b998f5")}</p>
              <h1 className="mt-1 text-[1.65rem] font-extrabold leading-[1.08] text-white sm:text-4xl">{displayTitle}</h1>
            </div>
            <SearchBox inputRef={searchInputRef} onClear={() => changeSearch("")} query={query} ready={searchReady} setQuery={changeSearch} />
          </div>
        </MotionDiv>
      ) : (
        <div className={`${compactTop ? "mb-3" : "mb-4"} grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,320px)] sm:items-end`}>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-[#F5CF00]">{t("to_liq_menyu_91432d5c")}</p>
            <h2 className="mt-1 text-2xl font-black text-white">{displayTitle}</h2>
          </div>
          <SearchBox inputRef={searchInputRef} onClear={() => changeSearch("")} query={query} ready={searchReady} setQuery={changeSearch} />
        </div>
      )}

      {!loading && menuSections.length ? (
        <div className="mf-counter-category-nav mf-menu-sticky sticky z-10 -mx-4 mt-3 min-w-0 px-4 pb-2" data-menu-category-nav="true" ref={categoryNavRef}>
          <div className="no-scrollbar mf-category-strip flex w-full min-w-0 max-w-full gap-2 overflow-x-auto py-1" ref={tabScrollerRef} {...drag}>
            {menuSections.map(({ category }) => (
              <button
                aria-pressed={activeCategoryId === category.id}
                className="mf-category-tab inline-flex min-h-11 shrink-0 items-center gap-1.5 px-4 py-2 text-sm font-semibold"
                key={category.id}
                onClick={() => scrollToCategory(category.id)}
                ref={(element) => setTabRef(category.id, element)}
                type="button"
              >
                <CatalogCategoryIcon code={category.code} className="size-[18px] shrink-0" />
                {category.name}
              </button>
            ))}
          </div>
          <div aria-hidden={!miniCategories?.length}
            className={`absolute inset-x-0 top-full bg-[var(--mf-page)] px-4 pb-2 ${miniCategories?.length ? "" : "invisible"}`}
            ref={miniNavRef}>
            <div aria-label={locale === "ru" ? "Виды напитков" : "Ichimlik turlari"} role="group"
              className="no-scrollbar mf-category-strip flex min-h-12 w-full min-w-0 gap-2 overflow-x-auto py-1"
              {...miniDrag}>
              {miniCategories?.length ? (
                <button type="button" aria-pressed={!activeMiniId} onClick={() => selectMiniCategory("")}
                  className="mf-category-tab inline-flex min-h-11 shrink-0 items-center px-4 py-2 text-sm font-semibold">
                  {locale === "ru" ? "Все" : "Barchasi"}
                </button>
              ) : null}
              {miniCategories?.map((item) => (
                <button key={item.id} type="button" aria-pressed={activeMiniId === item.id}
                  onClick={() => selectMiniCategory(item.id)}
                  className="mf-category-tab inline-flex min-h-11 shrink-0 items-center gap-1.5 px-4 py-2 text-sm font-semibold">
                  <CatalogCategoryIcon code={item.icon} className="size-[18px] shrink-0" />
                  {locale === "ru" ? (miniCategoryLabelsRu[item.name] ?? item.name) : item.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {error && !products.length ? (
        <div className="mf-card mt-5 p-6 text-center">
          <h2 className="text-2xl font-black text-white">{t("menyu_yuklanmadi_14ee1280")}</h2>
          <p className="mt-2 text-sm font-semibold text-white/60">{localizeCustomerCopy(error, locale)}</p>
          <button className="pressable ripple mf-button-primary mt-5 px-5 py-3 font-black" onClick={() => void load()} type="button">
            {t("qayta_urinish_422d2790")}</button>
        </div>
      ) : null}

      {error && products.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 border-y border-white/20 py-1 text-xs text-[color:var(--mf-text)]" role="status">
          <span>{t("menyu_yangilanmadi_oxirgi_yuklangan_ma_cb4f7af2")}</span>
          <button className="pressable mf-button-primary px-4 py-2 font-bold" onClick={() => void load()} type="button">{t("qayta_urinish_422d2790")}</button>
        </div>
      ) : null}

      <div className="mf-catalog-inset mt-4 grid min-w-0 gap-5 [overflow-anchor:none]" ref={catalogRef}>
        {loading
          ? (
              <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
                {Array.from({ length: 8 }, (_, index) => <ProductSkeleton key={index} />)}
              </div>
            )
          : menuSections.map(({ category, products }, sectionIndex) => {
              const filterId = miniFilter?.categoryId === category.id
                && category.miniCategories?.some((item) => item.id === miniFilter.id)
                ? miniFilter.id
                : "";
              const visibleProducts = filterId
                ? products.filter((product) => product.miniCategoryId === filterId)
                : products;
              const displayedProducts = visibleProducts.slice(0, limits[category.id] ?? PRODUCT_BATCH_SIZE);
              const hiddenCount = visibleProducts.length - displayedProducts.length;
              return (
                <section
                  className="scroll-mt-20 md:scroll-mt-32"
                  data-category-id={category.id}
                  key={category.id}
                  ref={(element) => setSectionRef(category.id, element)}
                >
                  <div className="mb-3 flex items-end justify-between gap-3">
                    <h2 className="mf-menu-section-heading flex min-w-0 flex-wrap items-baseline gap-x-2 text-2xl font-bold text-[color:var(--mf-text)]">
                      <span>{category.name}</span>
                      <span className="text-sm font-semibold tabular-nums text-[color:var(--mf-ink-accent)]">
                        <span aria-hidden="true">· </span>{visibleProducts.length} <span className="sr-only">{storefrontProductNoun(visibleProducts.length, locale)}</span>
                      </span>
                    </h2>
                    {category.description ? <p className="mf-menu-section-description hidden max-w-md text-right text-sm text-[color:var(--mf-muted)] md:block">{category.description}</p> : null}
                  </div>
                  {!visibleProducts.length && filterId ? (
                    <p className="py-4 text-sm text-[color:var(--mf-muted)]">
                      {t("bu_tanlov_bo_yicha_mahsulot_topilmadi_758be3e7")}
                    </p>
                  ) : null}
                  <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
                    {displayedProducts.map((product, index) => {
                      const context = intro ? menuLocationParams({
                        categoryId: category.id,
                        productId: product.id,
                        miniCategoryId: filterId,
                        query,
                      }).toString() : undefined;
                      return <ProductCard
                        {...(intro ? { anchorId: `menu-product-${product.id}` } : {})}
                        compact
                        eager={intro && sectionIndex === 0 && index < 4}
                        deferImage={intro && (sectionIndex > 0 || index >= 6)}
                        key={product.id}
                        {...(context ? { menuContext: context } : {})}
                        product={product}
                      />;
                    })}
                  </div>
                  {hiddenCount > 0 ? (
                    <button
                      type="button"
                      className="pressable mf-button-primary mt-3 min-h-11 rounded-xl px-4 text-sm font-bold"
                      onClick={() => setLimits((current) => ({
                        ...current,
                        [category.id]: (current[category.id] ?? PRODUCT_BATCH_SIZE) + PRODUCT_BATCH_SIZE,
                      }))}
                    >
                      {locale === "ru" ? "Показать ещё" : "Yana ko‘rsatish"} (+{Math.min(PRODUCT_BATCH_SIZE, hiddenCount)})
                      <span className="sr-only">: {category.name}</span>
                    </button>
                  ) : null}
                </section>
              );
            })}
      </div>

      {!loading && !error && !menuSections.length ? (
        <div className="mf-card mt-5 p-6 text-center text-sm font-bold text-white/60">
          <p>{t("bu_tanlov_bo_yicha_mahsulot_topilmadi_758be3e7")}</p>
          {query.trim() ? <button className="pressable mf-button-primary mt-3 min-h-11 px-4" type="button" onClick={clearSearch}>{t("qidiruvni_tozalash_03215a8f")}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function menuNavOffset(nav: HTMLDivElement) {
  return (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 8;
}

const miniCategoryLabelsRu: Record<string, string> = {
  "Issiq ichimliklar": "Горячие напитки",
  "Oddiy suv": "Вода",
  "Sharbatlar": "Соки",
  "Energetiklar": "Энергетики",
  "Sovuq choy": "Холодный чай",
  "Boshqa gazli ichimliklar": "Другие газированные напитки",
  "Boshqa ichimliklar": "Другие напитки",
};

function writeMenuSearchLocation(value: string) {
  const previous = new URLSearchParams(window.location.search);
  if (!previous.has("q") && !previous.has("product")) return;
  previous.delete("product");
  previous.delete("mini");
  if (value.trim()) previous.set("q", value.trim().slice(0, 100));
  else previous.delete("q");
  const search = previous.toString();
  window.history.replaceState(window.history.state, "", window.location.pathname + (search ? `?${search}` : ""));
}

function SearchBox({
  onClear,
  inputRef,
  query,
  ready,
  setQuery,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onClear: () => void;
  query: string;
  ready: boolean;
  setQuery: (value: string) => void;
}) {
  const t = useTranslations("Customer");
  const locale = useLocale();
  return (
    <SearchFrame className="mf-menu-search" cancelClassName="mf-menu-search-clear" cancel={{
      label: locale === "ru" ? "Отмена" : "Bekor",
      accessibleLabel: t("qidiruvni_tozalash_03215a8f"),
      onClick: (event) => {
        onClear();
        inputRef.current?.blur();
        event.currentTarget.blur();
      },
    }}>
      <input
        aria-label={t("menyudan_qidirish_6a70cb6e")}
        type="search"
        autoComplete="off"
        enterKeyHint="search"
        maxLength={100}
        placeholder={t("taom_yoki_ichimlik_qidiring_1f1190e2")}
        ref={inputRef}
        defaultValue={query}
        data-menu-search-ready={ready ? "true" : "false"}
        onChange={(event) => setQuery(event.target.value)}
      />
    </SearchFrame>
  );
}

function sortSetsFirst(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => getCategoryRank(a) - getCategoryRank(b));
}

function getCategoryRank(category: Category): number {
  return category.code?.toUpperCase() === "SETS" ? -1 : 0;
}

function ProductSkeleton() {
  return (
    <div className="mf-product-card mf-product-card-locked is-compact overflow-hidden">
      <div className="skeleton aspect-[1.22/1] w-full" />
      <div className="mf-product-copy grid gap-1.5 p-2.5">
        <div className="skeleton h-5 w-3/4 rounded-full" />
        <div className="skeleton h-3 w-full rounded-full" />
        <div className="flex items-center justify-between">
          <div className="skeleton h-5 w-20 rounded-full" />
          <div className="skeleton h-10 w-[5.65rem] rounded-full" />
        </div>
      </div>
    </div>
  );
}
