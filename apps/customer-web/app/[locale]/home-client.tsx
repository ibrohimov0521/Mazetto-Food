"use client";
import { useLocale, useTranslations } from "next-intl";

import { getPathname, Link } from "@/i18n/navigation";
import { ArrowUpRight, Search } from "lucide-react";
import Image from "next/image";
import { SearchFrame } from "@/components/shared-search-frame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ContactFooter } from "@/components/contact-footer";
import { HomeRepeatPicks } from "@/components/home-repeat-picks";
import { HomepageCampaignRail, HomepagePhotoRail } from "@/components/homepage-sliders";
import { CatalogCategoryIcon } from "../../../../packages/ui/src/catalog-category-icon";
import { MotionDiv, pageMotion, sectionMotion } from "@/components/motion-primitives";
import { ProductCard } from "@/components/product-card";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { scheduleCatalogRefresh } from "@/lib/catalog-refresh.mjs";
import { displayCategory, displayCustomerHome, displayProducts, homeProductSections, orderHomeItems, prepareHomeContent } from "@/lib/customer-display";
import type { Category, CustomerHome, Product } from "@/lib/types";
import "@/components/studio-home.css";

export default function Home({ initial }: { initial?: { categories: Category[]; products: Product[]; home: CustomerHome; checkedAt?: number | null } }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const [categories, setCategories] = useState<Category[]>(() => sortSetsFirst((initial?.categories ?? []).map((category) => displayCategory(category, locale))));
  const [products, setProducts] = useState<Product[]>(() => displayProducts(initial?.products ?? [], locale));
  const [home, setHome] = useState<CustomerHome>(() => displayCustomerHome(initial?.home ?? { heroSlides: [], promotions: [] }, locale));
  const [loading, setLoading] = useState(!initial);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  // Skips re-rendering every card when the background refresh matches what was
  // server-rendered, which is the common case behind the five-minute revalidate.
  const renderedRef = useRef(
    initial ? snapshot(initial.categories, initial.products, initial.home) : "",
  );

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    if (!initial) setLoading(true);
    setLoadError(null);
    try {
      const [nextCategories, nextProducts, nextHome] = await Promise.all([
        apiFetch<Category[]>("/customer/menu/categories"),
        apiFetch<Product[]>("/customer/menu/products"),
        apiFetch<CustomerHome>("/customer/home"),
      ]);
      if (version !== loadVersion.current) return;
      const { home: resolvedHome, products: homeProducts } = prepareHomeContent(nextProducts, nextHome);
      const next = snapshot(nextCategories, homeProducts, resolvedHome);
      if (next === renderedRef.current) return;
      renderedRef.current = next;
      setCategories(sortSetsFirst(nextCategories.map((category) => displayCategory(category, locale))));
      setProducts(displayProducts(homeProducts, locale));
      setHome(displayCustomerHome(resolvedHome, locale));
    } catch (error) {
      if (version !== loadVersion.current) return;
      setLoadError(error instanceof Error ? error.message : "Ma'lumotlarni yuklab bo'lmadi.");
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [initial, locale]);

  useEffect(() => {
    if (!initial) {
      void load();
      return () => { loadVersion.current++; };
    }

    const cancelRefresh = scheduleCatalogRefresh(initial.checkedAt, () => void load());
    return () => {
      cancelRefresh();
      loadVersion.current++;
    };
  }, [initial, load]);

  const { recommended, popular, combos } = useMemo(() => homeProductSections(products, home), [home, products]);
  const orderedCategories = useMemo(
    () => home.sections?.categories ? orderHomeItems(categories, home.sections.categories) : categories,
    [categories, home.sections?.categories],
  );
  // The public endpoint excludes inactive promotions/slides. Generated menu
  // fallback slides use the API's product-{id} identity and are not campaigns.
  const campaignSlides = home.heroSlides.filter(
    (slide) => (slide.imageUrl || slide.mobileImageUrl || slide.product?.imageUrl)
      && (!slide.product || slide.id !== "product-" + slide.product.id),
  );
  const hasCampaign = home.promotions.length > 0 || campaignSlides.length > 0;
  const primaryHero = home.heroSlides[0];
  const heroProduct = products.find((product) => product.id === primaryHero?.product?.id) ?? recommended[0] ?? popular[0] ?? products[0];

  return (
    <SiteShell>
      <div className="mf-page-gutter">
        <div className="mf-catalog-inset mf-studio-intro" data-has-campaign={hasCampaign || undefined}>
        <section className="mf-studio-hero" aria-labelledby="mazetto-counter-title">
          <div className="mf-studio-hero-copy">
            <h1 id="mazetto-counter-title">{locale === "ru" ? "Время для лаваша" : "Lavash vaqti"}</h1>
            <p>{locale === "ru" ? "Лаваши, бургеры и сеты" : "Lavash, burger va setlar"}</p>
            <Link className="mf-studio-hero-action" href="/menu">
              {locale === "ru" ? "Открыть меню" : "Menyuni ochish"}<ArrowUpRight aria-hidden="true" size={16} />
            </Link>
          </div>
          <picture className="mf-studio-hero-art" aria-hidden="true">
            <source media="(min-width: 768px)" srcSet="/studio-art/hero-wide.webp" />
            <source media="(max-width: 479px)" srcSet="/studio-art/hero-compact.webp" />
            <Image alt="" width={560} height={318} unoptimized fetchPriority="high" loading="eager" src="/studio-art/hero-small.webp" />
          </picture>
        </section>
        <form
          action={getPathname({ href: "/menu", locale })}
          className="mf-studio-search"
          method="get"
          role="search"
        >
          <SearchFrame showLeadingIcon={false} cancel={{
            label: locale === "ru" ? "Отмена" : "Bekor",
            accessibleLabel: t("qidiruvni_tozalash_03215a8f"),
            onClick: (event) => {
              event.currentTarget.closest("form")?.reset();
              event.currentTarget.closest("form")?.querySelector("input")?.blur();
              event.currentTarget.blur();
            },
          }}>
            <input
              aria-label={t("menyudan_qidirish_6a70cb6e")}
              autoComplete="off"
              enterKeyHint="search"
              maxLength={100}
              name="q"
              placeholder={locale === "ru" ? "Поиск блюд…" : "Taom qidirish…"}
              type="search"
            />
            <button aria-label={t("menyudan_qidirish_6a70cb6e")} className="mf-home-search-submit" type="submit">
              <Search aria-hidden="true" size={19} />
            </button>
          </SearchFrame>
        </form>

        {hasCampaign ? <HomepageCampaignRail photos={campaignSlides} promotions={home.promotions} /> : null}
        </div>

        {loading || orderedCategories.length ? (
          <StudioCategories categories={orderedCategories} loading={loading} />
        ) : null}

        {loadError ? (
          categories.length || products.length ? (
            <div className="mf-catalog-inset mb-3 flex flex-wrap items-center justify-between gap-x-3 border-y border-current/15 py-1 text-xs text-[color:var(--mf-muted)]" role="status">
              <span>{t("menyu_yangilanmadi_oxirgi_yuklangan_ma_cb4f7af2")}</span>
              <button className="pressable min-h-11 font-bold text-[color:var(--mf-ink-accent)]" onClick={() => void load()} type="button">
                {t("qayta_urinish_422d2790")}
              </button>
            </div>
          ) : (
            <section className="mf-catalog-inset pb-4" role="alert">
              <div className="mf-card p-4">
                <h2 className="text-lg font-black">{t("ma_lumotlar_yuklanmadi_797bb4d2")}</h2>
                <p className="mt-1 text-sm text-[color:var(--mf-muted)]">{loadError}</p>
                <button className="pressable mf-button-primary mt-2 min-h-11 px-4 font-bold" onClick={() => void load()} type="button">
                  {t("qayta_urinish_422d2790")}
                </button>
              </div>
            </section>
          )
        ) : null}

        <HomeRepeatPicks />

        {loading ? <SkeletonProductSection title={t("tavsiya_qilamiz_d9d499c9")} /> : <ProductSection products={recommended} title={t("tavsiya_qilamiz_d9d499c9")} firstSection />}

        {!hasCampaign || home.heroSlides.length > campaignSlides.length ? (
          <MotionDiv {...pageMotion} className="mf-catalog-inset mf-studio-gallery pb-4">
            <HomepagePhotoRail
              fallbackProduct={hasCampaign ? undefined : heroProduct}
              loading={loading}
              slides={hasCampaign ? home.heroSlides.filter((slide) => !campaignSlides.includes(slide)) : home.heroSlides}
            />
          </MotionDiv>
        ) : null}

        {loading ? (
          <>
            <SkeletonProductSection title={t("ko_p_buyurtma_qilinadi_997b31e0")} />
          </>
        ) : (
          <>
            <ProductSection products={popular} title={t("ko_p_buyurtma_qilinadi_997b31e0")} />
            <ProductSection products={combos} title={t("foydali_setlar_4e009779")} />
          </>
        )}

        <div className="pb-4">
          <ContactFooter showProfile />
        </div>
      </div>
    </SiteShell>
  );
}

function StudioCategories({ categories, loading }: { categories: Category[]; loading: boolean }) {
  const locale = useLocale();
  return (
    <section className="mf-catalog-inset mf-studio-categories" aria-labelledby="studio-categories-title">
      <h2 id="studio-categories-title">{locale === "ru" ? "Категории" : "Kategoriyalar"}</h2>
      <div className="mf-studio-category-grid" data-category-grid>
        {loading ? Array.from({ length: 9 }, (_, index) => <div className="mf-studio-category-placeholder skeleton" key={index} />) :
          categories.map((category, index) => {
            const artwork = categoryArtwork(category.code);
            return (
              <Link className="mf-studio-category" href={"/menu?category=" + encodeURIComponent(category.id)} key={category.id} data-category-id={category.id} aria-label={category.name}>
                <span className="mf-studio-category-image">
                  {artwork ? <Image alt="" aria-hidden="true" src={artwork} width={192} height={144} unoptimized loading={index < 6 ? "eager" : "lazy"} fetchPriority="low" />
                    : <CatalogCategoryIcon code={category.code} className="mf-studio-category-fallback" />}
                </span>
                <span className="mf-studio-category-name">{category.code?.toUpperCase() === "DONER" ? (locale === "ru" ? "Донер, клаб, хагги" : "Doner, klab, xaggi") : category.name}</span>
              </Link>
            );
          })}
      </div>
    </section>
  );
}

function categoryArtwork(code?: string | null): string | undefined {
  const artwork: Record<string, string> = {
    LAVASH: "lavash", CHICKEN_LAVASH: "chicken-lavash", BURGER: "burger", CHICKEN_BURGER: "chicken-burger",
    HOT_DOG: "hot-dog", DONER: "doner", BLYUDALAR: "blyudalar", FAST_FOOD: "fast-food",
    DRINKS: "drinks", SAUCES: "sauces", SETS: "sets",
  };
  const key = code?.toUpperCase() ?? "";
  const name = Object.hasOwn(artwork, key) ? artwork[key] : undefined;
  return name ? "/studio-art/" + name + ".webp" : undefined;
}

function sortSetsFirst(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => getCategoryRank(a) - getCategoryRank(b));
}

function getCategoryRank(category: Category): number {
  if (category.code?.toUpperCase() === "SETS") {
    return -1;
  }

  return 0;
}

function ProductSection({ products, title, firstSection = false }: { products: Product[]; title: string; firstSection?: boolean }) {
  if (!products.length) {
    return null;
  }

  return (
    <MotionDiv {...sectionMotion} className="mf-home-products mf-studio-products mf-catalog-inset pb-7">
      <h2 className="mf-section-heading mf-studio-section-title">{title}</h2>
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
        {products.map((product, index) => <ProductCard compact eager={firstSection && index < 2} stableImage={firstSection && index < 2} deferImage={!firstSection || index >= 2} key={product.id} product={product} />)}
      </div>
    </MotionDiv>
  );
}

function SkeletonProductSection({ title }: { title: string }) {
  return (
    <section className="mf-catalog-inset pb-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="mf-section-heading">{title}</h2>
        <div className="skeleton h-5 w-24 rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <div className="mf-card overflow-hidden" key={index}>
            <div className="skeleton aspect-square w-full" />
            <div className="grid gap-2 p-3">
              <div className="skeleton h-5 w-3/4 rounded-full" />
              <div className="skeleton h-3 w-full rounded-full" />
              <div className="skeleton h-3 w-2/3 rounded-full" />
              <div className="flex items-center justify-between">
                <div className="skeleton h-5 w-20 rounded-full" />
                <div className="skeleton h-10 w-10 rounded-full" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function snapshot(categories: Category[], products: Product[], home: CustomerHome): string {
  return JSON.stringify([categories, products, home]);
}
