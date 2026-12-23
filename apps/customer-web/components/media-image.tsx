"use client";

import Image, { getImageProps } from "next/image";
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { whenCatalogImageIsNear } from "../lib/near-catalog-image";
import { productImage, sourceMenuImage } from "../lib/cart";

type MediaImageProps = {
  alt: string;
  src?: string | null | undefined;
  mobileSrc?: string | null | undefined;
  mobileSizes?: string | undefined;
  aspectClassName?: string;
  className?: string;
  imageClassName?: string;
  sizes: string;
  priority?: boolean;
  eager?: boolean;
  deferUntilNear?: boolean;
  stableHydration?: boolean;
  fit?: "cover" | "contain";
  fallbackLabel?: string;
  fallbackArtwork?: React.ReactNode;
};

const mobileMedia = "(max-width: 767px)";
const mediaOrigin = process.env.NEXT_PUBLIC_MEDIA_URL?.replace(/\/$/, "");

export const MediaImage = forwardRef<HTMLDivElement, MediaImageProps>(function MediaImage(props, ref) {
  // A source change resets loading atomically, including when an image is already cached.
  return <MediaImageContent {...props} key={JSON.stringify([props.src, props.mobileSrc])} ref={ref} />;
});

const MediaImageContent = forwardRef<HTMLDivElement, MediaImageProps>(function MediaImageContent({
  alt,
  src,
  mobileSrc,
  mobileSizes,
  aspectClassName = "aspect-[4/3]",
  className = "",
  imageClassName = "",
  sizes,
  priority = false,
  eager = false,
  deferUntilNear = false,
  stableHydration = false,
  fit = "cover",
  fallbackLabel = "Rasm tayyorlanmoqda",
  fallbackArtwork,
}: MediaImageProps, ref) {
  const container = useRef<HTMLDivElement | null>(null);
  const imageElement = useRef<HTMLImageElement | null>(null);
  const [near, setNear] = useState(false);
  const defer = deferUntilNear && !priority && !eager;
  const setContainer = useCallback((node: HTMLDivElement | null) => {
    container.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  useEffect(() => {
    const node = container.current;
    if (!defer || near || !node) return;
    return whenCatalogImageIsNear(node, () => setNear(true));
  }, [defer, near]);
  const [loaded, setLoaded] = useState(priority || eager);
  const [failed, setFailed] = useState(false);
  const [mobileFailed, setMobileFailed] = useState(false);
  const [useSourceFallback, setUseSourceFallback] = useState(false);
  const resolvedSrc = useMemo(() => productImage(src), [src]);
  const sourceFallbackSrc = useMemo(() => sourceMenuImage(src), [src]);
  const activeSrc = useSourceFallback && sourceFallbackSrc ? sourceFallbackSrc : resolvedSrc;
  const canUseNextImage = isNextImageCompatible(activeSrc);
  const resolvedMobile = productImage(mobileSrc);
  const hasMobileSource = Boolean(resolvedMobile && resolvedMobile !== activeSrc && !mobileFailed);
  const mobileSrcSet = hasMobileSource && isNextImageCompatible(resolvedMobile)
    ? getImageProps({ alt, fill: true, sizes: mobileSizes ?? sizes, src: resolvedMobile }).props.srcSet ?? resolvedMobile
    : resolvedMobile;

  const handleImageError = useCallback(() => {
    if (hasMobileSource && window.matchMedia(mobileMedia).matches) {
      setMobileFailed(true);
      return;
    }

    if (!useSourceFallback && sourceFallbackSrc) {
      setLoaded(false);
      setUseSourceFallback(true);
      return;
    }

    setFailed(true);
  }, [hasMobileSource, sourceFallbackSrc, useSourceFallback]);

  // Next Image reassigns src on hydration when an onError prop is present.
  // For already visible SSR images, recover missed errors via native state
  // instead of restarting a successful image request.
  useEffect(() => {
    if (!stableHydration || !canUseNextImage || failed || (defer && !near)) return;
    const img = imageElement.current;
    if (!img) return;
    img.addEventListener("error", handleImageError);
    if (img.complete && img.currentSrc && img.naturalWidth === 0) handleImageError();
    return () => img.removeEventListener("error", handleImageError);
  }, [stableHydration, canUseNextImage, failed, defer, near, activeSrc, handleImageError]);

  const image = canUseNextImage ? (
    <Image
      alt={alt}
      className={`transition-opacity duration-300 ease-out ${fit === "cover" ? "object-cover" : "object-contain"} ${loaded ? "opacity-100" : "opacity-0"} ${imageClassName}`}
      fetchPriority={priority ? "high" : "auto"}
      fill
      loading={priority || eager ? "eager" : "lazy"}
      onError={stableHydration ? undefined : handleImageError}
      ref={stableHydration ? imageElement : undefined}
      onLoad={() => setLoaded(true)}
      priority={priority && !hasMobileSource}
      sizes={sizes}
      src={activeSrc}
    />
  ) : (
    <img
      alt={alt}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
      className={`h-full w-full transition-opacity duration-300 ease-out ${fit === "cover" ? "object-cover" : "object-contain"} ${loaded ? "opacity-100" : "opacity-0"} ${imageClassName}`}
      loading={priority || eager ? "eager" : "lazy"}
      onError={handleImageError}
      onLoad={() => setLoaded(true)}
      src={activeSrc}
    />
  );

  return (
    <div
      className={`relative overflow-hidden ${aspectClassName} ${className}`}
      ref={setContainer}
    >
      {!loaded && !failed ? <div className="skeleton absolute inset-0" /> : null}
      {failed || !activeSrc ? (
        fallbackArtwork ?? <MediaFallback label={fallbackLabel} />
      ) : defer && !near ? null : mobileSrc ? (
        <picture>
          {hasMobileSource ? <source media={mobileMedia} sizes={mobileSizes ?? sizes} srcSet={mobileSrcSet} /> : null}
          {image}
        </picture>
      ) : image}
    </div>
  );
});

function isNextImageCompatible(src: string): boolean {
  if (!src) {
    return false;
  }

  if (src.startsWith("/")) {
    return true;
  }

  if (!mediaOrigin) {
    return false;
  }

  return src.startsWith(`${mediaOrigin}/`);
}

function MediaFallback({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_50%_20%,rgba(245,207,0,0.22),transparent_48%),linear-gradient(145deg,rgba(0,79,85,0.92),rgba(8,104,106,0.78))] px-4 text-center">
      <div>
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-white/14 bg-white/10 text-[#F5CF00] shadow-[0_12px_34px_rgba(245,207,0,0.18)]">
          <svg aria-hidden="true" className="h-6 w-6" fill="none" viewBox="0 0 24 24">
            <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11Z" stroke="currentColor" strokeWidth="2" />
            <path d="m5 17 4.2-4.2a1.5 1.5 0 0 1 2.1 0L13 14.5l2.2-2.2a1.5 1.5 0 0 1 2.1 0L20 15" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
            <path d="M15.5 8.5h.01" stroke="currentColor" strokeLinecap="round" strokeWidth="3" />
          </svg>
        </div>
        <p className="mt-3 line-clamp-2 text-xs font-black leading-4 text-[#F5F5EF]/78">{label}</p>
      </div>
    </div>
  );
}
