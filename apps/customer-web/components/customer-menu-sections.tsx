"use client";
import { CatalogCategoryIcon } from "../../../packages/ui/src/catalog-category-icon";
import { useLocale, useTranslations } from "next-intl";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useHorizontalDrag } from "@/lib/use-horizontal-drag";
import { ProductCard } from "./product-card";
import { MotionDiv, pageMotion } from "./motion-primitives";
import { apiFetch } from "../lib/api";
import { displayCategory, displayProducts } from "../lib/customer-display";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import type { Category, Product } from "../lib/types";

export function CustomerMenuSections({
  compactTop = false,
  intro = true,
  title,
  initial,
}: {
  compactTop?: boolean;
  intro?: boolean;
  title?: string;
  initial?: { categories: Category[]; products: Product[] };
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
  const [selectedMiniId, setSelectedMiniId] = useState("");
  const miniCategories = categories.find((category) => category.id === activeCategoryId)?.miniCategories;
  const hasMiniCategories = Boolean(miniCategories?.length);
  const activeMiniId = miniCategories?.some((item) => item.id === selectedMiniId)
    ? selectedMiniId
    : "";
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const tabScrollerRef = useRef<HTMLDivElement | null>(null);
  const categoryNavRef = useRef<HTMLDivElement | null>(null);
  const initialCategoryHandledRef = useRef(false);
  const manualScrollRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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

    const timeout = window.setTimeout(() => void load(), 2500);
    return () => window.clearTimeout(timeout);
  }, [initial, load]);

  const menuSections = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return categories
      .map((category) => ({
        category,
        products: products.filter((product) => {
          const searchMatch = !normalized || `${product.name} ${product.description ?? ""}`.toLowerCase().includes(normalized);
          return product.categoryId === category.id && searchMatch;
        }),
      }))
      .filter((section) => !normalized || section.products.length);
  }, [categories, products, query]);

  useEffect(() => {
    if (!menuSections.length) {
      return;
    }

    if (!activeCategoryId || !menuSections.some((section) => section.category.id === activeCategoryId)) {
      setActiveCategoryId(menuSections[0]?.category.id ?? "");
    }
  }, [activeCategoryId, menuSections]);

  useEffect(() => {
    if (initialCategoryHandledRef.current || loading || !menuSections.length) {
      return;
    }

    initialCategoryHandledRef.current = true;
    const nextCategory = new URLSearchParams(window.location.search).get("category");

    if (nextCategory && menuSections.some((section) => section.category.id === nextCategory)) {
      window.requestAnimationFrame(() => scrollToCategory(nextCategory, "auto"));
    }
  }, [loading, menuSections]);

  useEffect(() => {
    if (!menuSections.length) {
      return;
    }

    const nav = categoryNavRef.current;
    const stickyOffset = nav ? (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 8 : 84;
    const visibleSections = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => entry.isIntersecting ? visibleSections.add(entry.target) : visibleSections.delete(entry.target));
        if (manualScrollRef.current && Date.now() < manualScrollRef.current) {
          return;
        }

        const visible = [...visibleSections].sort((a, b) => Math.abs(a.getBoundingClientRect().top - stickyOffset) - Math.abs(b.getBoundingClientRect().top - stickyOffset));
        const nextId = visible[0]?.getAttribute("data-category-id");
        if (nextId) {
          setActiveCategoryId(nextId);
        }
      },
      { rootMargin: `-${stickyOffset}px 0px -50% 0px`, threshold: [0, 0.01] },
    );

    for (const section of menuSections) {
      const element = sectionRefs.current.get(section.category.id);
      if (element) {
        observer.observe(element);
      }
    }

    return () => observer.disconnect();
  }, [menuSections, hasMiniCategories]);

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

  function clearSearch() {
    setQuery("");
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  function scrollToCategory(
    nextCategoryId: string,
    behavior: ScrollBehavior = "smooth",
  ) {
    if (nextCategoryId !== activeCategoryId) setSelectedMiniId("");
    const target = sectionRefs.current.get(nextCategoryId);
    if (!target) {
      setActiveCategoryId(nextCategoryId);
      return;
    }

    manualScrollRef.current = Date.now() + 650;
    setActiveCategoryId(nextCategoryId);
    const nav = categoryNavRef.current;
    const stickyOffset = nav ? (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 8 : 76;
    const top = target.getBoundingClientRect().top + window.scrollY - stickyOffset;
    window.scrollTo({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : behavior, top: Math.max(0, top) });
  }

  function selectMiniCategory(id: string) {
    setSelectedMiniId(id);
    window.requestAnimationFrame(() => scrollToCategory(activeCategoryId));
  }

  return (
    <div className={`mf-page-gutter w-full pb-8 ${compactTop ? "pt-1" : "pt-3 md:pt-5"}`}>
      {intro ? (
        <MotionDiv {...pageMotion} className="mf-menu-intro mf-organic px-4 pb-4 pt-3 sm:p-5">
          <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,360px)] lg:items-end">
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-wide text-[#F5CF00]">{t("mazetto_food_menyusi_74b998f5")}</p>
              <h1 className="mt-1 text-[1.65rem] font-black leading-[1.02] text-white sm:text-4xl">{displayTitle}</h1>
            </div>
            <SearchBox inputRef={searchInputRef} onClear={clearSearch} query={query} setQuery={setQuery} />
          </div>
        </MotionDiv>
      ) : (
        <div className={`${compactTop ? "mb-3" : "mb-4"} grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,320px)] sm:items-end`}>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-[#F5CF00]">{t("to_liq_menyu_91432d5c")}</p>
            <h2 className="mt-1 text-2xl font-black text-white">{displayTitle}</h2>
          </div>
          <SearchBox inputRef={searchInputRef} onClear={clearSearch} query={query} setQuery={setQuery} />
        </div>
      )}

      {!loading && menuSections.length ? (
        <div className="mf-menu-sticky sticky z-10 -mx-4 mt-3 min-w-0 px-4 pb-2" data-menu-category-nav="true" ref={categoryNavRef}>
          <div className="no-scrollbar mf-category-strip flex w-full min-w-0 max-w-full gap-2 overflow-x-auto py-1" ref={tabScrollerRef} {...drag}>
            {menuSections.map(({ category }) => (
              <button
                aria-pressed={activeCategoryId === category.id}
                className="mf-category-tab inline-flex min-h-10 shrink-0 items-center gap-1.5 px-4 py-2 text-sm font-semibold"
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
          {miniCategories?.length ? (
            <div aria-label={locale === "ru" ? "Виды напитков" : "Ichimlik turlari"} role="group"
              className="no-scrollbar mf-category-strip flex w-full min-w-0 gap-2 overflow-x-auto py-1" {...miniDrag}>
              <button type="button" aria-pressed={!activeMiniId} onClick={() => selectMiniCategory("")}
                className="mf-category-tab inline-flex min-h-10 shrink-0 items-center px-4 py-2 text-sm font-semibold">
                {locale === "ru" ? "Все" : "Barchasi"}
              </button>
              {miniCategories.map((item) => (
                <button key={item.id} type="button" aria-pressed={activeMiniId === item.id}
                  onClick={() => selectMiniCategory(item.id)}
                  className="mf-category-tab inline-flex min-h-10 shrink-0 items-center gap-1.5 px-4 py-2 text-sm font-semibold">
                  <CatalogCategoryIcon code={item.icon} className="size-[18px] shrink-0" />
                  {locale === "ru" ? (miniCategoryLabelsRu[item.name] ?? item.name) : item.name}
                </button>
              ))}
            </div>
          ) : null}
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
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-white/20 py-3 text-sm text-white" role="status">
          <span>{t("menyu_yangilanmadi_oxirgi_yuklangan_ma_cb4f7af2")}</span>
          <button className="pressable mf-button-primary px-4 py-2 font-bold" onClick={() => void load()} type="button">{t("qayta_urinish_422d2790")}</button>
        </div>
      ) : null}

      <div className="mf-catalog-inset mt-4 grid min-w-0 gap-5">
        {loading
          ? (
              <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
                {Array.from({ length: 8 }, (_, index) => <ProductSkeleton key={index} />)}
              </div>
            )
          : menuSections.map(({ category, products }, sectionIndex) => {
              const visibleProducts = category.id === activeCategoryId && activeMiniId
                ? products.filter((product) => product.miniCategoryId === activeMiniId)
                : products;
              return (
                <section
                  className="scroll-mt-20 md:scroll-mt-32"
                  data-category-id={category.id}
                  key={category.id}
                  ref={(element) => setSectionRef(category.id, element)}
                >
                  <div className="mb-3 flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wide text-[#F5CF00]">{visibleProducts.length} {t("ta_mahsulot_27250bf2")}</p>
                      <h2 className="mf-menu-section-heading text-2xl font-bold text-[color:var(--mf-text)]">{category.name}</h2>
                    </div>
                    {category.description ? <p className="mf-menu-section-description hidden max-w-md text-right text-sm text-[color:var(--mf-muted)] md:block">{category.description}</p> : null}
                  </div>
                  {!visibleProducts.length && category.id === activeCategoryId && activeMiniId ? (
                    <p className="py-4 text-sm text-[color:var(--mf-muted)]">
                      {t("bu_tanlov_bo_yicha_mahsulot_topilmadi_758be3e7")}
                    </p>
                  ) : null}
                  <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
                    {visibleProducts.map((product, index) => <ProductCard compact eager={intro && sectionIndex === 0 && index < 4} key={product.id} product={product} />)}
                  </div>
                </section>
              );
            })}
      </div>

      {!loading && !error && !menuSections.length ? (
        <div className="mf-card mt-5 p-6 text-center text-sm font-bold text-white/60">
          {t("bu_tanlov_bo_yicha_mahsulot_topilmadi_758be3e7")}</div>
      ) : null}
    </div>
  );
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

function SearchBox({
  onClear,
  inputRef,
  query,
  setQuery,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onClear: () => void;
  query: string;
  setQuery: (value: string) => void;
}) {
  const t = useTranslations("Customer");
  return (
    <div className="relative min-w-0">
      <input
        aria-label={t("menyudan_qidirish_6a70cb6e")}
        type="search"
        autoComplete="off"
        className="mf-input w-full px-12 py-3.5 font-semibold"
        placeholder={t("taom_yoki_ichimlik_qidiring_1f1190e2")}
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl leading-none text-[color:var(--mf-ink-accent)]">
        ⌕
      </span>
      {query ? (
        <button
          aria-label={t("qidiruvni_tozalash_03215a8f")}
          className="pressable absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-[#0A7168]/10 text-lg font-black text-[color:var(--mf-ink-accent)]"
          onClick={onClear}
          type="button"
        >
          {t("x_11f6ad8e")}</button>
      ) : null}
    </div>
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
