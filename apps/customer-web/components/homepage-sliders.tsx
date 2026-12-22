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
  const photos = slides.filter((slide) => slide.imageUrl || slide.mobileImageUrl || slide.product?.imageUrl);

  if (!photos.length && fallbackProduct?.imageUrl) {
    photos.push({
      id: fallbackProduct.id,
      title: fallbackProduct.name,
      imageUrl: fallbackProduct.imageUrl,
      sortOrder: 0,
    });
  }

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
      {opened && <HomepagePhotoDialog opened={opened} onClose={() => setOpened(null)} />}
    </>
  );
}

function HomepagePhotoDialog({ opened, onClose }: { opened: HomepageHeroSlide; onClose: () => void }) {
  const t = useTranslations("Customer");
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialogRef.current?.open) dialogRef.current?.showModal(); }, []);
  return (
        <dialog
          aria-label={opened.title}
          className="mf-story-dialog"
          onClick={(event) => {
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
          onClose={onClose}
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
  );
}

export function HomepageCampaignRail({ promotions, photos }: { promotions: HomepagePromotion[]; photos: HomepageHeroSlide[] }) {
  const t = useTranslations("Customer");
  const [opened, setOpened] = useState<HomepageHeroSlide | null>(null);
  const itemCount = promotions.length + photos.length;
  if (!itemCount) return null;
  // Start with one of each kind; the remaining approved cards stay in the same rail.
  const entries = Array.from({ length: Math.max(promotions.length, photos.length) }, (_, index) => [
    ...(promotions[index] ? [{ kind: "promotion" as const, item: promotions[index] }] : []),
    ...(photos[index] ? [{ kind: "photo" as const, item: photos[index] }] : []),
  ]).flat();
  return (
    <section aria-label={t("homepageCampaign")} className="mf-counter-campaign" data-home-campaign data-single={itemCount === 1 || undefined}>
      <ScrollCarousel autoRotate={false} controls={false} itemCount={itemCount} label={t("homepageCampaign")} trackClassName="mf-counter-campaign-track">
        {entries.map(({ kind, item }) => {
          if (kind === "photo") {
            return <button
              key={"photo-" + item.id}
              type="button"
              className="mf-counter-campaign-card" data-campaign-kind="photo"
              aria-label={t("openPhoto", { title: item.title })}
              aria-haspopup="dialog"
              onClick={() => setOpened(item)}
            >
              <span className="mf-counter-campaign-copy"><strong>{item.title}</strong><span>{t("ko_rish_daae90c2")}</span></span>
              <MediaImage alt="" aspectClassName="mf-counter-campaign-art" fit="cover" fallbackLabel={item.title}
                mobileSrc={item.mobileImageUrl} sizes="(max-width: 767px) 30vw, 190px"
                src={item.imageUrl || item.mobileImageUrl || item.product?.imageUrl} />
            </button>;
          }
          const href = item.targetUrl || (item.product ? "/product/" + item.product.id
            : item.category ? "/menu?category=" + encodeURIComponent(item.category.id) : "/menu");
          const media = item.imageUrl || item.mobileImageUrl || item.product?.imageUrl || item.category?.imageUrl;
          const percent = Number(item.discountPercent);
          const badge = item.badge?.trim() || (percent > 0 && percent <= 100
            ? t("promotionDiscount", { percent: formatCustomerNumber(percent) }) : null);
          return <Link className="mf-counter-campaign-card" key={"offer-" + item.id} href={href} data-artwork={!!media || undefined}>
            <span className="mf-counter-campaign-copy">
              {badge ? <span className="mf-counter-campaign-badge">{badge}</span> : null}
              <strong>{item.title}</strong>
              {item.description?.trim() ? <span className="mf-counter-campaign-description">{item.description.trim()}</span> : null}
              <span>{item.ctaLabel || t("ko_rish_daae90c2")} <ArrowRight aria-hidden="true" size={14} /></span>
            </span>
            {media ? <MediaImage alt="" aspectClassName="mf-counter-campaign-art" fit="cover"
              mobileSrc={item.mobileImageUrl} sizes="(max-width: 767px) 30vw, 190px" src={media} /> : null}
          </Link>;
        })}
      </ScrollCarousel>
      {opened && <HomepagePhotoDialog opened={opened} onClose={() => setOpened(null)} />}
    </section>
  );
}
