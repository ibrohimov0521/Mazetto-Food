"use client";
import { useTranslations } from "next-intl";

import { ArrowRight, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useEffect, useRef, useState } from "react";
import { ScrollCarousel } from "./carousel-controls";
import { MediaImage } from "./media-image";
import { formatCustomerNumber } from "../lib/customer-display";
import "./homepage-sliders.css";
import type { HomepageHeroSlide, HomepagePromotion, Product } from "../lib/types";

export function HomepagePhotoRail({ slides, fallbackProduct, loading, compact = false, prioritizeFirst = false }: {
  slides: HomepageHeroSlide[];
  fallbackProduct: Product | undefined;
  loading: boolean;
  compact?: boolean;
  prioritizeFirst?: boolean;
}) {
  const t = useTranslations("Customer");
  const [opened, setOpened] = useState<HomepageHeroSlide | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const photos = slides.filter((slide) => slide.imageUrl || slide.mobileImageUrl || slide.product?.imageUrl);

  if (!photos.length && fallbackProduct?.imageUrl) {
    photos.push({
      id: fallbackProduct.id,
      title: fallbackProduct.name,
      imageUrl: fallbackProduct.imageUrl,
      sortOrder: 0,
    });
  }

  useEffect(() => {
    if (opened && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
  }, [opened]);

  return (
    <>
      {loading || photos.length ? (
        <ScrollCarousel
          controls={false}
          itemCount={photos.length}
          label={t("mazetto_taomlari_c11c4a49")}
          trackClassName={"mf-story-track no-scrollbar" + (compact ? " mf-story-track-compact" : "")}
        >
          {loading && !photos.length ? (
            <><div className="mf-story-preview skeleton" /><div className="mf-story-preview skeleton" /></>
          ) : photos.map((slide, index) => (
            <button
              aria-label={t("openPhoto", { title: slide.title })}
              aria-haspopup="dialog"
              className="mf-story-preview"
              key={slide.id}
              onClick={() => setOpened(slide)}
              type="button"
            >
              <MediaImage
                alt=""
                aspectClassName="h-full"
                fallbackLabel={slide.title}
                src={slide.imageUrl || slide.mobileImageUrl || slide.product?.imageUrl}
                mobileSrc={slide.mobileImageUrl}
                priority={prioritizeFirst && index === 0}
                mobileSizes={compact ? "(max-width: 767px) 128px, 44vw" : "44vw"}
                sizes={compact ? "(max-width: 767px) 128px, (max-width: 1023px) 212px, 20vw" : "(max-width: 639px) 44vw, (max-width: 1023px) 212px, 20vw"}
              />
            </button>
          ))}
        </ScrollCarousel>
      ) : null}
      {opened ? (
        <dialog
          aria-label={opened.title}
          className="mf-story-dialog"
          onClick={(event) => {
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
          onClose={() => setOpened(null)}
          ref={dialogRef}
        >
          <div className="mf-story-viewer">
            <button
              aria-label={t("yopish_483046a0")}
              className="mf-story-close"
              onClick={() => dialogRef.current?.close()}
              type="button"
            >
              <X aria-hidden="true" size={20} />
            </button>
            <MediaImage
              alt={opened.title}
              aspectClassName="mf-story-image"
              eager
              fit="contain"
              fallbackLabel={opened.title}
              mobileSrc={opened.mobileImageUrl}
              sizes="(max-width: 767px) 92vw, 704px"
              src={opened.imageUrl || opened.mobileImageUrl || opened.product?.imageUrl}
            />
          </div>
        </dialog>
      ) : null}
    </>
  );
}

export function PromotionSlider({ promotions, compact = false, prioritizeFirst = false }: { promotions: HomepagePromotion[]; compact?: boolean; prioritizeFirst?: boolean }) {
  const t = useTranslations("Customer");
  if (!promotions.length) return null;

  return (
    <div className={compact ? "mf-offers mf-offers-compact pb-3" : "mf-offers pb-8"}>
      <h2 className="mf-section-heading mb-3">{t("aksiyalar_0f33a44b")}</h2>
      <ScrollCarousel
        itemCount={promotions.length}
        label={t("aksiyalar_0f33a44b")}
        trackClassName="mf-offers-track no-scrollbar"
      >
        {promotions.map((promotion, index) => {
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
            <div className="mf-offer-slide" key={promotion.id}>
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
                    priority={prioritizeFirst && index === 0}
                    sizes="(max-width: 767px) calc(100vw - 36px), 23vw"
                    src={imageUrl}
                  />
                ) : null}
              </Link>
            </div>
          );
        })}
      </ScrollCarousel>
    </div>
  );
}
