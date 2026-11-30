"use client";
import { useLocale, useTranslations } from "next-intl";

import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MediaImage } from "./media-image";
import { formatMoney } from "../lib/cart";
import { formatCustomerNumber } from "../lib/customer-display";
import "./homepage-sliders.css";
import type { HomepageHeroSlide, HomepagePromotion, Product } from "../lib/types";

export function HomepageHeroSlider({ slides, fallbackProduct, menuHref, loading }: {
  slides: HomepageHeroSlide[];
  fallbackProduct: Product | undefined;
  menuHref: string;
  loading: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const safeSlides = useMemo(() => slides.filter((slide) => slide.title), [slides]);
  const index = safeSlides.length ? activeIndex % safeSlides.length : 0;
  const activeSlide = safeSlides[index];

  function goTo(index: number) {
    if (!safeSlides.length) return;
    setActiveIndex((index + safeSlides.length) % safeSlides.length);
  }

  const product = activeSlide ? activeSlide.product : fallbackProduct;
  const title = activeSlide?.title ?? fallbackProduct?.name ?? "MAZETTO FOOD";
  const imageUrl = activeSlide?.imageUrl || activeSlide?.mobileImageUrl || product?.imageUrl;
  const subtitle = activeSlide?.subtitle?.trim() || "";
  const href = activeSlide?.targetUrl ?? (activeSlide?.product ? `/product/${activeSlide.product.id}` : menuHref);

  return (
    <section aria-label={t("mazetto_taomlari_c11c4a49")} aria-roledescription={t("karusel_89b47e15")} className="mf-home-hero mf-hero-restored" data-home-slider>
      <div className="mf-hero-copy">
        <p className="mf-hero-eyebrow">{activeSlide?.badge || t("mazetto_food_2300a7ce")}</p>
        <h1 aria-live="polite">{title}</h1>
        {subtitle ? <p className="mf-hero-description">{subtitle}</p> : null}
        <div className="mf-hero-actions">
          <Link className="pressable mf-button-primary mf-home-order-cta" href={href}>
            {activeSlide?.ctaLabel ?? t("buyurtma_berish_35f24ff1")}
          </Link>
          {product ? <p className="mf-hero-price">{formatMoney(product.sellingPrice, locale)}</p> : null}
          {safeSlides.length > 1 ? (
            <div className="mf-hero-navigation">
              <button aria-label={t("oldingi_slayd_f6129426")} className="mf-slider-arrow" onClick={() => goTo(index - 1)} type="button">
                <ChevronLeft aria-hidden="true" size={20} />
              </button>
              <span className="mf-hero-count" aria-hidden="true">{index + 1} / {safeSlides.length}</span>
              <button aria-label={t("keyingi_slayd_98327368")} className="mf-slider-arrow" onClick={() => goTo(index + 1)} type="button">
                <ChevronRight aria-hidden="true" size={20} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <div className="mf-home-hero-media" onTouchStart={(event) => {
        const touch = event.touches[0];
        touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
      }} onTouchCancel={() => { touchStart.current = null; }} onTouchEnd={(event) => {
        const start = touchStart.current;
        const end = event.changedTouches[0];
        touchStart.current = null;
        if (!start || !end) return;
        const dx = end.clientX - start.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(end.clientY - start.y)) goTo(index + (dx < 0 ? 1 : -1));
      }}>
        {loading ? <div className="skeleton h-full" /> : <MediaImage
          alt=""
          aspectClassName="h-full"
          fit="cover"
          priority
          mobileSrc={activeSlide?.mobileImageUrl}
          mobileSizes="calc(100vw - 24px)"
          sizes="(max-width: 767px) calc(100vw - 24px), (max-width: 1152px) 54vw, 605px"
          src={imageUrl}
        />}
      </div>
    </section>
  );
}

export function PromotionSlider({ promotions }: { promotions: HomepagePromotion[] }) {
  const t = useTranslations("Customer");
  const trackId = useId();
  const trackRef = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState({ before: false, after: false });

  function updatePosition() {
    const track = trackRef.current;
    if (!track) return;

    const before = track.scrollLeft > 1;
    const after = track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
    setPosition((current) =>
      current.before === before && current.after === after ? current : { before, after },
    );
  }

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const observer = new ResizeObserver(updatePosition);
    observer.observe(track);
    return () => observer.disconnect();
  }, [promotions.length]);

  function scrollOffers(direction: -1 | 1) {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({
      left: direction * track.clientWidth,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  if (!promotions.length) return null;

  return (
    <section aria-labelledby={trackId + "-title"} className="mf-offers mx-auto max-w-6xl px-4 pb-8">
      <div className="mf-offers-header">
        <h2 className="mf-section-heading" id={trackId + "-title"}>{t("aksiyalar_0f33a44b")}</h2>
        {position.before || position.after ? (
          <div className="mf-offers-controls">
            <button aria-controls={trackId} aria-label={t("oldingi_slayd_f6129426")} disabled={!position.before} onClick={() => scrollOffers(-1)} type="button">
              <ChevronLeft aria-hidden="true" size={20} />
            </button>
            <button aria-controls={trackId} aria-label={t("keyingi_slayd_98327368")} disabled={!position.after} onClick={() => scrollOffers(1)} type="button">
              <ChevronRight aria-hidden="true" size={20} />
            </button>
          </div>
        ) : null}
      </div>
      <ul className="mf-offers-track no-scrollbar" id={trackId} onScroll={updatePosition} ref={trackRef}>
        {promotions.map((promotion) => {
          const href = promotion.targetUrl || (promotion.product
            ? "/product/" + promotion.product.id
            : promotion.category ? "/menu?category=" + encodeURIComponent(promotion.category.id) : "/menu");
          const imageUrl = promotion.imageUrl || promotion.mobileImageUrl || promotion.product?.imageUrl || promotion.category?.imageUrl;
          const percent = Number(promotion.discountPercent);
          const badge = promotion.badge?.trim() || (percent > 0 && percent <= 100
            ? t("promotionDiscount", { percent: formatCustomerNumber(percent) })
            : null);
          const description = promotion.description?.trim();
          return (
            <li key={promotion.id}>
              <Link className="mf-offer" data-has-artwork={Boolean(imageUrl)} href={href}>
                <div className="mf-offer-copy">
                  {badge ? <span className="mf-offer-badge">{badge}</span> : null}
                  <h3>{promotion.title}</h3>
                  {description ? <p>{description}</p> : null}
                  <span className="mf-offer-action">
                    {promotion.ctaLabel || t("ko_rish_daae90c2")}
                    <ArrowRight aria-hidden="true" size={16} />
                  </span>
                </div>
                {imageUrl ? (
                  <MediaImage
                    alt=""
                    aspectClassName="mf-offer-art"
                    mobileSizes="calc(100vw - 36px)"
                    mobileSrc={promotion.mobileImageUrl}
                    sizes="(max-width: 767px) calc(100vw - 36px), (max-width: 1152px) 23vw, 246px"
                    src={imageUrl}
                  />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
