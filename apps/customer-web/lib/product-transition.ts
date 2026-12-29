"use client";

type CatalogOrigin = { productId: string; href: string; scroll: number; at: number };
const originKey = "mazetto.product.origin.v1";
const maxAge = 30 * 60 * 1000;
let navigating = false;

function findPart(root: HTMLElement, part: string) {
  return root.querySelector<HTMLElement>(part);
}
const parts = [
  ["media", ".mf-product-media, .mf-product-detail-image"],
  ["title", ".mf-product-title, .mf-product-summary h1"],
  ["price", ".mf-product-price, .mf-product-detail-price"],
] as const;

function assign(root: HTMLElement | null, changed: Set<HTMLElement>) {
  if (!root) return;
  for (const [part, selector] of parts) {
    const element = findPart(root, selector);
    if (!element) continue;
    element.style.setProperty("view-transition-name", "mz-product-" + part);
    changed.add(element);
  }
}

function waitForDestination(find: () => HTMLElement | null, timeout = 1000): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: HTMLElement | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      window.clearTimeout(timer);
      resolve(value);
    };
    const check = () => { const found = find(); if (found?.isConnected) done(found); };
    const observer = new MutationObserver(check);
    const timer = window.setTimeout(() => done(null), timeout);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    check();
  });
}

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export function rememberCatalogOrigin(productId: string, pathname: string, query: string) {
  if (pathname !== "/" && pathname !== "/menu") return;
  try {
    const origin: CatalogOrigin = { productId, href: pathname + query, scroll: Math.max(0, window.scrollY), at: Date.now() };
    sessionStorage.setItem(originKey, JSON.stringify(origin));
  } catch { /* Browser storage is optional. */ }
}

export function readCatalogOrigin(productId: string): CatalogOrigin | null {
  try {
    const value: CatalogOrigin = JSON.parse(sessionStorage.getItem(originKey) ?? "null");
    if (!value || value.productId !== productId || !Number.isFinite(value.scroll) ||
        value.scroll < 0 || !Number.isFinite(value.at) || Date.now() - value.at > maxAge ||
        !/^\/(?:menu)?(?:\?[^#]*)?$/.test(value.href)) return null;
    return value;
  } catch { return null; }
}

export function productDestination(id: string, detail: boolean): HTMLElement | null {
  const selector = detail ? "[data-mz-detail-id]" : "[data-mz-card-id]";
  const attr = detail ? "mzDetailId" : "mzCardId";
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((node) => node.dataset[attr] === id && node.getClientRects().length > 0) ?? null;
}

// Only the clicked card participates, even if the same product appears in several
// home sections. Unsupported/reduced-motion browsers navigate immediately.
export function navigateProduct(source: HTMLElement | null, navigate: () => void, find: () => HTMLElement | null, restoreScroll?: number) {
  if (navigating) return;
  const canAnimate = !!source && typeof document.startViewTransition === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden;
  if (!canAnimate) {
    navigate();
    if (restoreScroll !== undefined) void waitForDestination(find).then(async () => { await nextFrame(); window.scrollTo({top: restoreScroll, behavior: "instant"}); });
    return;
  }
  navigating = true;
  const changed = new Set<HTMLElement>();
  let navigated = false;
  const run = () => { if (!navigated) { navigated = true; navigate(); } };
  const clean = () => {
    navigating = false;
    changed.forEach((node) => node.style.removeProperty("view-transition-name"));
    document.documentElement.removeAttribute("data-mz-product-transition");
  };
  assign(source, changed);
  document.documentElement.setAttribute("data-mz-product-transition", "");
  try {
    const transition = document.startViewTransition(async () => {
      // Clear old names after the first snapshot: never create duplicate names.
      changed.forEach((node) => node.style.removeProperty("view-transition-name"));
      run();
      const target = await waitForDestination(find);
      if (!target) return;
      await nextFrame();
      if (restoreScroll !== undefined) window.scrollTo({top: restoreScroll, behavior: "instant"});
      assign(target, changed);
    });
    void transition.finished.then(clean, () => { run(); clean(); });
    void transition.ready.catch(() => {});
  } catch { run(); clean(); }
}
