"use client";

import { useEffect } from "react";

const selector = 'dialog[open], [role="dialog"][aria-modal="true"], [data-mz-drawer-open="true"]';
function activeOverlays() {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((node) =>
    node.isConnected && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden"
    && !node.closest("[hidden]"),
  );
}

/** Native dialogs own their focus trap; custom dialogs can ask whether they own Escape. */
export function isTopOverlay(node: HTMLElement | null): boolean {
  if (!node) return false;
  const open = activeOverlays();
  // A native modal is in the browser top layer even if earlier in DOM order.
  const native = open.filter(item => item instanceof HTMLDialogElement && item.open);
  return (native.at(-1) ?? open.at(-1)) === node;
}

/** A single document-level lock; nested dialogs never restore a stale body overflow. */
export function OverlayRuntime() {
  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    const viewport = window.visualViewport;
    let original: { rootOverflow: string; bodyOverflow: string; rootGutter: string; rootOverscroll: string; bodyOverscroll: string; x: number; y: number; location: string } | null = null;
    let frame = 0;
    let lockUntil = false;
    function syncViewport() {
      // Do not change layout from pinch zoom; only adapt to virtual keyboard.
      const height = viewport && Math.abs(viewport.scale - 1) < .02 ? viewport.height : window.innerHeight;
      const offset = viewport && Math.abs(viewport.scale - 1) < .02 ? viewport.offsetTop : 0;
      root.style.setProperty("--mz-overlay-vh", Math.floor(height) + "px");
      root.style.setProperty("--mz-overlay-vtop", Math.floor(offset) + "px");
    }
    function restore() {
      if (!original) return;
      root.style.overflow = original.rootOverflow;
      body.style.overflow = original.bodyOverflow;
      root.style.scrollbarGutter = original.rootGutter;
      root.style.overscrollBehavior = original.rootOverscroll;
      body.style.overscrollBehavior = original.bodyOverscroll;
      const { x, y, location } = original;
      original = null;
      root.removeAttribute("data-mz-overlay-active");
      if (window.location.pathname + window.location.search === location && (Math.abs(window.scrollY - y) > 2 || Math.abs(window.scrollX - x) > 2)) window.scrollTo({left:x,top:y,behavior:"instant"});
    }
    function sync() {
      frame = 0;
      if (activeOverlays().length) {
        lockUntil = true;
        if (!original) {
          original = { rootOverflow: root.style.overflow, bodyOverflow: body.style.overflow, rootGutter: root.style.scrollbarGutter, rootOverscroll: root.style.overscrollBehavior, bodyOverscroll: body.style.overscrollBehavior, x:window.scrollX, y:window.scrollY, location:window.location.pathname + window.location.search };
          if (window.innerWidth - root.clientWidth > 0) root.style.scrollbarGutter = "stable";
          root.style.overflow = "hidden";
          body.style.overflow = "hidden";
          root.style.overscrollBehavior = "none";
          body.style.overscrollBehavior = "none";
          root.setAttribute("data-mz-overlay-active", "");
        }
      } else if (lockUntil) {
        lockUntil = false;
        restore();
      }
      syncViewport();
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    const observer = new MutationObserver(schedule);
    // Only changes that can open/close overlays; avoid observing every typed value/style.
    observer.observe(body, {subtree:true,childList:true,attributes:true,attributeFilter:["open","aria-modal","data-mz-drawer-open","hidden"]});
    viewport?.addEventListener("resize", syncViewport);
    viewport?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize",schedule);
    sync();
    return () => {
      observer.disconnect(); if (frame) cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize",syncViewport);
      viewport?.removeEventListener("scroll",syncViewport);
      window.removeEventListener("resize",schedule);
      restore();
      root.style.removeProperty("--mz-overlay-vh");
      root.style.removeProperty("--mz-overlay-vtop");
    };
  }, []);
  return null;
}
