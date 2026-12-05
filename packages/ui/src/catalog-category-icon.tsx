import type { ReactElement } from "react";

const shapes: Record<string, ReactElement> = {
  LAVASH: (
    <>
      <path d="m5 19 1-9 8-6 5 4-1 10-8 3Z" />
      <path d="m6 10 5 3 8-5m-8 5-1 8m3-5 2-1" />
    </>
  ),
  BURGER: (
    <>
      <path d="M3 11a9 7 0 0 1 18 0ZM3 17h18l-1 3H4Zm1-3h3l2 1 2-1h9" />
      <path d="M10 7h.1m4 0h.1" />
    </>
  ),
  HOT_DOG: (
    <>
      <path d="M4 16 15 5a4 4 0 0 1 6 6L10 22a4 4 0 0 1-6-6Z" />
      <path d="m4 16-2-2a3 3 0 0 1 0-4l8-8a3 3 0 0 1 4 0l2 2M6 17l3-1 1-3 3-1 1-3 3-1" />
    </>
  ),
  DONER: (
    <>
      <path d="M3 9c2-5 10-8 17 0l1 8-8 4-9-5Z" />
      <path d="m3 9 4 2 3-1 3 3 3-2 4 1m-7 1v8" />
    </>
  ),
  BLYUDALAR: (
    <>
      <ellipse cx="12" cy="13" rx="10" ry="7" />
      <path d="M5 13c2-4 5-4 7-2 2-3 6-2 7 1m-10 4 2-1m4 1 2-1" />
    </>
  ),
  FAST_FOOD: (
    <>
      <path d="m5 10 2 11h10l2-11c-5 5-9 5-14 0Z" />
      <path d="M6 11 4 5l4-1 2 9m0-5 1-6 4 1-1 10m2-6 4-2-2 7" />
    </>
  ),
  DRINKS: (
    <>
      <path d="M5 8h14l-2 13H7Zm-1 0h16m-8 0 2-5 4-1m-9 11h7" />
    </>
  ),
  SAUCES: (
    <>
      <path d="M3 11h18l-3 8H6Zm3 0c1-3 4-3 6-2 1-3 4-4 6 2m-4-7 2-2" />
    </>
  ),
  SETS: (
    <>
      <path d="M4 8h16l2 5v7H2v-7Zm4 0 2-4h4l2 4M2 13h20m-13 3h6" />
    </>
  ),
  COLA: (
    <>
      <path d="M9 3h6v4l2 5v8H7v-8l2-5Zm-2 10h10m-10 4h10" />
      <path d="M10 3V1h4v2" />
    </>
  ),
  FANTA: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 5c0-2 2-4 5-4 0 3-2 4-5 4Zm-4 4 8 8m0-8-8 8" />
    </>
  ),
  PEPSI: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M4 8c5 6 10 0 16 3M4 13c5 6 10 0 16 3" />
    </>
  ),
  HOT_DRINKS: (
    <>
      <path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Zm13 1h2a2 2 0 0 1 0 4h-2M3 22h16M7 6c-2-2 2-2 0-4m5 4c-2-2 2-2 0-4" />
    </>
  ),
  WATER: (
    <path d="M12 2c3 5 7 9 7 13a7 7 0 0 1-14 0c0-4 4-8 7-13Zm-4 13a4 4 0 0 0 4 4" />
  ),
  JUICE: <path d="M6 8h12l-2 13H8Zm8 0 3-5 4-1M8 13h8M4 4l2 1M8 1v3" />,
  ENERGY_DRINKS: <path d="m13 2-8 12h6l-1 8 9-12h-6Z" />,
  ICED_TEA: (
    <path d="M5 8h14l-2 13H7Zm6 0 2-5 4-1m-8 11 2-2 2 2-2 2Zm4 3 2-2 2 2-2 2Z" />
  ),
  SODA: (
    <>
      <path d="M7 3h10l1 4v12l-1 2H7l-1-2V7Zm0 4h10" />
      <circle cx="11" cy="12" r="1" />
      <circle cx="14" cy="16" r="1.5" />
    </>
  ),
  OTHER: <path d="M4 5h6v6H4Zm10 0h6v6h-6ZM4 15h6v6H4Zm10 0h6v6h-6Z" />,
};

export type CatalogMiniCategory = { id: string; name: string; icon: string };

export function CatalogCategoryIcon({
  code,
  className,
}: {
  code?: string | undefined;
  className?: string;
}) {
  const key = code?.replace(/^CHICKEN_/, "") ?? "";
  const shape = Object.hasOwn(shapes, key) ? shapes[key] : shapes.OTHER;
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="20"
      viewBox="0 0 24 24"
      width="20"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape}
    </svg>
  );
}
