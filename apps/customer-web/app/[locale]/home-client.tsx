"use client";
import { useLocale, useTranslations } from "next-intl";

import { getPathname, Link, useRouter } from "@/i18n/navigation";
import { ArrowUpRight, Search } from "lucide-react";
import Image from "next/image";
import { SearchFrame } from "@/components/shared-search-frame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCarouselRotation } from "@/components/carousel-controls";
import { ContactFooter } from "@/components/contact-footer";
import { HomeRepeatPicks } from "@/components/home-repeat-picks";
import { HomepageCampaignRail, HomepagePhotoRail } from "@/components/homepage-sliders";
import { MediaImage } from "@/components/media-image";
import { CatalogCategoryIcon } from "../../../../packages/ui/src/catalog-category-icon";
import { MotionDiv, pageMotion, sectionMotion } from "@/components/motion-primitives";
import { ProductCard } from "@/components/product-card";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { scheduleCatalogRefresh } from "@/lib/catalog-refresh.mjs";
import { displayCategory, displayCustomerHome, displayProducts, homeProductSections, orderHomeItems, prepareHomeContent } from "@/lib/customer-display";
import type { Category, CustomerHome, Product } from "@/lib/types";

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
        <div className="mf-catalog-inset mf-counter-front" data-has-campaign={hasCampaign || undefined}>
        <section className="mf-counter-hero" aria-labelledby="mazetto-counter-title">
          <div className="mf-counter-hero-copy">
            <span className="mf-counter-hero-name">Mazetto Food</span>
            <h1 id="mazetto-counter-title">{locale === "ru" ? "Время для лаваша" : "Lavash vaqti"}</h1>
            <p>{locale === "ru" ? "Лаваши, бургеры и сеты" : "Lavash, burger va setlar"}</p>
            <Link className="mf-counter-hero-action" href="/menu">
              {locale === "ru" ? "Открыть меню" : "Menyuni ochish"}<ArrowUpRight aria-hidden="true" size={16} />
            </Link>
          </div>
          <div className="mf-counter-hero-photo">
            <Image
              alt=""
              fill
              fetchPriority="high"
              loading="eager"
              sizes="(max-width: 479px) 42vw, (max-width: 900px) 50vw, 620px"
              src="/menu-media/source/products/tandir-lavash.webp"
            />
          </div>
        </section>
        {hasCampaign ? <HomepageCampaignRail photos={campaignSlides} promotions={home.promotions} /> : null}
        </div>
        <form
          action={getPathname({ href: "/menu", locale })}
          className="mf-catalog-inset flex items-center gap-2 pb-3 pt-4 lg:pt-5"
          method="get"
          role="search"
        >
          <SearchFrame cancel={{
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
              placeholder={t("taom_yoki_ichimlik_qidiring_1f1190e2")}
              type="search"
            />
            <button aria-label={t("menyudan_qidirish_6a70cb6e")} className="mf-home-search-submit" type="submit">
              <Search aria-hidden="true" size={19} />
            </button>
          </SearchFrame>
        </form>

        {loading || orderedCategories.length ? (
          <MotionDiv {...sectionMotion} className="pb-4 md:pb-6">
            <CategoryLoop categories={orderedCategories} loading={loading} />
          </MotionDiv>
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

        {loading ? <SkeletonProductSection title={t("tavsiya_qilamiz_d9d499c9")} /> : <ProductSection products={recommended} title={t("tavsiya_qilamiz_d9d499c9")} />}

        {!hasCampaign || home.heroSlides.length > campaignSlides.length ? (
          <MotionDiv {...pageMotion} className="pb-4">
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

function CategoryLoop({ categories, loading }: { categories: Category[]; loading: boolean }) {
  const t = useTranslations("Customer");
  const router = useRouter();
  const track = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const repeat = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const rotation = useCarouselRotation(overflow, () => {}, null);

  useEffect(() => {
    const rail = track.current;
    const group = first.current;
    if (!rail || !group) return;
    const observer = new ResizeObserver(() => {
      setOverflow(!loading && group.offsetWidth > rail.clientWidth + 2);
    });
    observer.observe(rail);
    observer.observe(group);
    return () => observer.disconnect();
  }, [loading]);

  useEffect(() => {
    const rail = track.current;
    const group = first.current;
    const copy = repeat.current;
    if (!rotation.rotating || !rail || !group || !copy) return;

    let frame = 0;
    let previousTime: number | undefined;
    let position = rail.scrollLeft;

    function advance(now: number) {
      if (!rail || !group || !copy) return;
      const period = copy.offsetLeft - group.offsetLeft;
      if (previousTime !== undefined && period > 0) {
        if (Math.abs(rail.scrollLeft - position) > 1.5) position = rail.scrollLeft;
        position = (position + Math.min(50, now - previousTime) * 0.024) % period;
        rail.scrollLeft = position;
      }
      previousTime = now;
      frame = window.requestAnimationFrame(advance);
    }

    frame = window.requestAnimationFrame(advance);
    return () => window.cancelAnimationFrame(frame);
  }, [rotation.rotating]);

  function tile(category: Category) {
    return (
      <>
        <MediaImage
          alt=""
          aspectClassName="h-12 w-12 sm:h-14 sm:w-14"
          className="rounded-md"
          fallbackLabel={category.name}
          sizes="56px"
          src={categoryImage(category)}
        />
        <span className="inline-flex items-center justify-center gap-1.5">
          <CatalogCategoryIcon code={category.code} className="size-4 shrink-0" />
          {category.name}
        </span>
      </>
    );
  }

  return (
    <section aria-label={t("categoryCarousel")} ref={rotation.ref} {...rotation.events}>
      {overflow ? (
        <button className="sr-only focus:not-sr-only" onClick={rotation.toggle} type="button">
          {t(rotation.playing ? "carouselPause" : "carouselPlay")}
        </button>
      ) : null}
      <div className="mf-category-loop no-scrollbar" ref={track}>
        <div className="mf-category-loop-group" ref={first}>
          {loading ? Array.from({ length: 5 }, (_, index) => <div className="mf-home-category-card-skeleton skeleton" key={index} />) :
            categories.map((category) => (
              <Link className="mf-home-category-card" href={"/menu?category=" + encodeURIComponent(category.id)} key={category.id}>
                {tile(category)}
              </Link>
            ))}
        </div>
        {overflow ? (
          <div aria-hidden="true" className="mf-category-loop-group" ref={repeat}>
            {categories.map((category) => (
              <div className="mf-home-category-card" key={category.id} onClick={() => router.push("/menu?category=" + encodeURIComponent(category.id))}>
                {tile(category)}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function categoryImage(category: Category): string {
  const images: Record<string, string> = {
    LAVASH: "/categories/lavash.webp",
    CHICKEN_LAVASH: "/categories/chicken-lavash.webp",
    BURGER: "/categories/burger.webp",
    CHICKEN_BURGER: "/categories/chicken-burger.webp",
    HOT_DOG: "/categories/hot-dog.webp",
    DONER: "/categories/doner.webp",
    BLYUDALAR: "/categories/blyudalar.webp",
    FAST_FOOD: "/categories/fast-food.webp",
    DRINKS: "/categories/drinks.webp",
    SAUCES: "/categories/sauces.webp",
    SETS: "/categories/sets.webp",
  };
  return images[category.code?.toUpperCase() ?? ""] ?? category.imageUrl ?? "";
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

function ProductSection({ products, title, eager = false }: { products: Product[]; title: string; eager?: boolean }) {
  const t = useTranslations("Customer");
  if (!products.length) {
    return null;
  }

  return (
    <MotionDiv {...sectionMotion} className="mf-home-products mf-catalog-inset pb-7">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="mf-section-heading">{title}</h2>
        <Link className="pressable mf-section-link inline-flex min-h-10 items-center text-sm font-semibold" href="/menu">{t("menyuni_ko_rish_cdf1cbe5")}</Link>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
        {products.map((product, index) => <ProductCard compact eager={eager && index < 4} key={product.id} product={product} />)}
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
