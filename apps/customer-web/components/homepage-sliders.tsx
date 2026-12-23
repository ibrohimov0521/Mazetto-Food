"use client";
import { useLocale, useTranslations } from "next-intl";

import { ArrowRight, ChevronDown, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { MediaImage } from "./media-image";
import { formatCustomerNumber } from "../lib/customer-display";
import "./homepage-sliders.css";
import type { HomepageHeroSlide, HomepagePromotion, Product } from "../lib/types";

export function HomepagePhotoRail({ slides, fallbackProduct, loading }: {
  slides: HomepageHeroSlide[];
  fallbackProduct: Product | undefined;
  loading: boolean;
}) {
  const photos = slides.filter((slide) => slide.imageUrl || slide.mobileImageUrl || slide.product?.imageUrl);
  if (!photos.length && fallbackProduct?.imageUrl) {
    photos.push({ id: fallbackProduct.id, title: fallbackProduct.name, imageUrl: fallbackProduct.imageUrl, sortOrder: 0 });
  }
  if (loading && !photos.length) return <div className="mf-studio-gallery-placeholder skeleton" aria-hidden="true" />;
  return <HomepageCampaignRail promotions={[]} photos={photos} gallery />;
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

function CampaignArtworkFallback() {
  return (
    <div aria-hidden="true" className="mf-studio-campaign-fallback">
      <span className="mf-studio-campaign-fallback-mark" />
    </div>
  );
}

export function HomepageCampaignRail({ promotions, photos, gallery = false }: { promotions: HomepagePromotion[]; photos: HomepageHeroSlide[]; gallery?: boolean }) {
  const t = useTranslations("Customer");
  const locale = useLocale();
  const [opened, setOpened] = useState<HomepageHeroSlide | null>(null);
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const entries = Array.from({ length: Math.max(promotions.length, photos.length) }, (_, index) => [
    ...(promotions[index] ? [{ kind: "promotion" as const, item: promotions[index] }] : []),
    ...(photos[index] ? [{ kind: "photo" as const, item: photos[index] }] : []),
  ]).flat();
  const count = entries.length;
  if (!count) return null;
  const title = promotions.length
    ? locale === "ru" ? "Акции и предложения" : "Aksiyalar va takliflar"
    : gallery ? t("mazetto_taomlari_c11c4a49") : locale === "ru" ? "Выбор Mazetto" : "Mazetto tanlovi";
  const visible = expanded ? entries : entries.slice(0, 2);
  return (
    <section aria-label={title} className="mf-studio-campaign" data-home-campaign={!gallery || undefined} data-home-gallery={gallery || undefined} data-expanded={expanded || undefined} data-single={count === 1 || undefined}>
      <div className="mf-studio-campaign-heading">
        <h2>{title}</h2>
        {count > 2 ? <button type="button" className="mf-studio-campaign-all" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded((value) => !value)}>
          {expanded ? locale === "ru" ? "Свернуть" : "Yig‘ish" : (locale === "ru" ? "Все" : "Barchasi") + " (" + count + ")"}
          <ChevronDown aria-hidden="true" size={16} />
        </button> : null}
      </div>
      <div id={contentId} className="mf-studio-campaign-grid">
        {visible.map(({ kind, item }, index) => {
          if (kind === "photo") {
            return <button key={"photo-" + item.id} type="button" className="mf-studio-campaign-card" data-campaign-kind="photo" data-artwork="true"
              aria-label={t("openPhoto", { title: item.title })} aria-haspopup="dialog" onClick={() => setOpened(item)}>
              <span className="mf-studio-campaign-copy"><strong>{item.title}</strong><ArrowRight aria-hidden="true" size={16} /></span>
              <MediaImage alt="" aspectClassName="mf-studio-campaign-art" fit="cover" fallbackArtwork={<CampaignArtworkFallback />}
                eager={index < 2 && !gallery} mobileSrc={item.mobileImageUrl}
                sizes="(max-width: 479px) 76px, (max-width: 767px) 140px, 180px"
                src={item.imageUrl || item.mobileImageUrl || item.product?.imageUrl} />
            </button>;
          }
          const href = item.targetUrl || (item.product ? "/product/" + item.product.id
            : item.category ? "/menu?category=" + encodeURIComponent(item.category.id) : "/menu");
          const media = item.imageUrl || item.mobileImageUrl || item.product?.imageUrl || item.category?.imageUrl;
          const percent = Number(item.discountPercent);
          const badge = item.badge?.trim() || (percent > 0 && percent <= 100
            ? t("promotionDiscount", { percent: formatCustomerNumber(percent) }) : null);
          return <Link className="mf-studio-campaign-card" key={"offer-" + item.id} href={href} data-artwork={!!media || undefined}>
            <span className="mf-studio-campaign-copy">
              {badge ? <span className="mf-studio-campaign-badge">{badge}</span> : null}
              <strong>{item.title}</strong>
              {item.description?.trim() ? <span className="mf-studio-campaign-description">{item.description.trim()}</span> : null}
              <span className="mf-studio-campaign-cta">{item.ctaLabel || t("ko_rish_daae90c2")} <ArrowRight aria-hidden="true" size={14} /></span>
            </span>
            {media ? <MediaImage alt="" aspectClassName="mf-studio-campaign-art" fit="cover" mobileSrc={item.mobileImageUrl} fallbackArtwork={<CampaignArtworkFallback />}
              eager={index < 2 && !gallery} sizes="(max-width: 479px) 76px, (max-width: 767px) 140px, 180px" src={media} /> : null}
          </Link>;
        })}
      </div>
      {opened && <HomepagePhotoDialog opened={opened} onClose={() => setOpened(null)} />}
    </section>
  );
}
