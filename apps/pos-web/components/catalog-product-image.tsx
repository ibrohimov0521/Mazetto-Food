"use client";

import Image from "next/image";
import { useState } from "react";
import { handleProductImageError, productImage } from "../lib/media";
import {
  canOptimizeProductImage,
  CASHIER_IMAGE_QUALITY,
  CASHIER_IMAGE_WIDTH,
} from "../lib/media-image-config.mjs";

type CatalogProductImageProps = {
  src?: string | null | undefined;
  eager?: boolean;
  variant?: "cashier";
};

export function CatalogProductImage(props: CatalogProductImageProps) {
  return <CatalogProductImageContent key={props.src ?? "missing"} {...props} />;
}

function CatalogProductImageContent({
  src,
  eager = false,
  variant,
}: CatalogProductImageProps) {
  const [attempt, setAttempt] = useState<"primary" | "legacy" | "original">("primary");
  const cashierThumbnail = variant === "cashier" && attempt === "primary";
  const resolvedSrc = productImage(src);
  const optimized =
    attempt !== "original" &&
    canOptimizeProductImage(resolvedSrc, process.env.NEXT_PUBLIC_MEDIA_URL);

  if (optimized) {
    // Desktop and the shared optimizer may roll out separately. Try the
    // existing cached thumbnail before falling back to the full photo.
    return (
      <Image
        src={resolvedSrc}
        alt=""
        {...(cashierThumbnail
          ? { width: CASHIER_IMAGE_WIDTH, height: CASHIER_IMAGE_WIDTH, quality: CASHIER_IMAGE_QUALITY }
          : { fill: true, sizes: "(max-width: 767px) 50vw, 256px", quality: 75 })}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : "auto"}
        decoding="async"
        onError={() => setAttempt(cashierThumbnail ? "legacy" : "original")}
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt=""
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : "auto"}
      decoding="async"
      onError={(event) => handleProductImageError(event.currentTarget)}
    />
  );
}
