"use client";
import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";
import { optimisticCartChange } from "./optimistic-cart-change.mjs";

import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";

import { splitDrinkTitleVolume } from "@/lib/product-discovery.mjs";
import { SearchFrame } from "@/components/shared-search-frame";

import { usePageScrollChrome } from "./use-page-scroll-chrome";

import Image from "next/image";
import { ArrowLeft, ArrowRight, ChevronRight, PackageCheck, ShoppingBag } from "lucide-react";
import { formatStorefrontMoney, formatStorefrontProductCount } from "@/lib/storefront-format.mjs";
import { groupCartSuggestions, selectTelegramCartSuggestions, telegramSuggestionPrice } from "@/lib/cart-suggestions.mjs";
import { useTelegramLanguage } from "./telegram-locale";
import { telegramCategoryName, telegramMenuCopy, telegramMenuTextAtEvent, telegramQuantityLabel } from "./telegram-menu-copy";
import { CatalogCategoryIcon } from "../../../../packages/ui/src/catalog-category-icon";
import type { Category } from "@/lib/types";
import { ProductAddons } from "@/components/product-addons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { customerCartVariantLabel } from "@/lib/customer-display";
import { useCheckoutKeyboard } from "@/lib/use-checkout-keyboard";
import { createMediaRemotePattern } from "@/lib/media-remote-pattern.mjs";
import { loadTelegramBridge } from "@/lib/telegram-sdk.mjs";
import type { DeliveryPoint } from "@/lib/delivery-location";
import { trackingLabel, trackingStatus } from "@/lib/order-tracking";
import {
  TelegramCheckout,
  TelegramOrders,
  type TrackedOrder,
} from "./telegram-checkout";
import { TelegramProfile, type TelegramProfileData } from "./telegram-profile";
import styles from "./telegram-menu.module.css";

type TelegramApp = {
  initData: string;
  ready(): void;
  expand(): void;
  openTelegramLink(url: string): void;
  close(): void;
  isVersionAtLeast?(version: string): boolean;
  BackButton?: {
    show(): void;
    hide(): void;
    onClick(callback: () => void): void;
    offClick(callback: () => void): void;
  };
  requestContact?(callback: (shared: boolean) => void): void;
  LocationManager?: {
    init(callback: () => void): void;
    isInited: boolean;
    isLocationAvailable: boolean;
    getLocation(
      callback: (
        location: {
          latitude: number;
          longitude: number;
          horizontal_accuracy: number | null;
        } | null,
      ) => void,
    ): void;
  };
};
type Product = {
  id: string;
  revision: string;
  name: string;
  description?: string | null;
  price: number;
  isCombo?: boolean;
  imageUrl: string | null;
  category: { id: string; name: string };
  miniCategoryId?: string | null;
  variants: { id: string; name: string; price: number }[];
  modifiers: {
    id: string;
    name: string;
    price: number;
    min: number;
    max: number;
    imageUrl?: string | null;
  }[];
};
type Cart = {
  total: string;
  items: {
    id: string;
    productId?: string;
    name: string;
    variant: string | null;
    quantity: number;
    unitPrice?: string;
    lineTotal?: string;
    modifiers?: { name: string; quantity: number; price: string }[];
  }[];
};
function hasPlainChoice(product: Product) {
  return product.variants.length <= 1 && product.modifiers.every(({ min }) => min === 0);
}
type CartAction = "dec" | "inc" | "remove";
type Menu = {
  products: Product[];
  categories?: Category[];
  linked: boolean;
  botLink: string | null;
  cart: Cart | null;
};

function optimizedCatalogSource(src: string) {
  if (/^\/(?:products|categories|menu-media)\//.test(src)) return src;
  try {
    const url = new URL(src);
    // Same-origin catalog images can use the existing local image rewrites.
    if (
      typeof window !== "undefined" &&
      url.origin === window.location.origin &&
      /^\/(?:products|categories|menu-media)\//.test(url.pathname)
    ) {
      return url.pathname + url.search;
    }
    const pattern = createMediaRemotePattern(process.env.NEXT_PUBLIC_MEDIA_URL);
    if (
      url.protocol === pattern.protocol + ":" &&
      url.hostname === pattern.hostname &&
      url.port === pattern.port &&
      url.pathname.startsWith(pattern.pathname.slice(0, -2))
    )
      return src;
  } catch {
    // Unknown media hosts retain the original direct-image behavior.
  }
  return null;
}

function CatalogPhoto({
  src,
  detail = false,
}: {
  src: string;
  detail?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const optimized = failed ? null : optimizedCatalogSource(src);
  return (
    <Image
      src={optimized ?? src}
      alt=""
      className={detail ? styles.hero : undefined}
      width={detail ? 620 : 320}
      height={detail ? 360 : 230}
      sizes={
        detail
          ? "(max-width: 770px) calc(100vw - 56px), 714px"
          : "(max-width: 599px) calc(50vw - 19px), (max-width: 770px) calc((100vw - 48px) / 3), 241px"
      }
      unoptimized={!optimized}
      onError={optimized ? () => setFailed(true) : undefined}
    />
  );
}

function CartThumbnail({ src, tile = false }: { src: string | null | undefined; tile?: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = src && !failed ? optimizedCatalogSource(src) : null;
  return (
    <span className={styles.cartThumbnail} aria-hidden="true">
      {image ? (
        <Image src={image} width={tile ? 144 : 56} height={tile ? 144 : 56} alt="" loading="lazy"
          fetchPriority="low" onError={() => setFailed(true)} />
      ) : (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 8h14l1 13H4L5 8Z M9 9V6a3 3 0 0 1 6 0v3" />
        </svg>
      )}
    </span>
  );
}

function telegram() {
  return (window as Window & { Telegram?: { WebApp?: TelegramApp } }).Telegram
    ?.WebApp;
}

async function locateInTelegram(): Promise<DeliveryPoint | null | undefined> {
  const app = telegram();
  const manager = app?.LocationManager;
  if (!manager || app.isVersionAtLeast?.("8.0") === false) return undefined;
  if (!manager.isInited)
    await new Promise<void>((resolve) => manager.init(resolve));
  if (!manager.isLocationAvailable) return undefined;
  const location = await new Promise<{
    latitude: number;
    longitude: number;
    horizontal_accuracy: number | null;
  } | null>((resolve) => manager.getLocation(resolve));
  if (!location) return null;
  const accuracy = location.horizontal_accuracy;
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    ...(accuracy !== null && Number.isFinite(accuracy) && accuracy >= 0
      ? { accuracyMeters: Math.min(accuracy, 100000) }
      : {}),
    source: "gps",
  };
}

function post<T>(route: string, body: object, signal?: AbortSignal) {
  return apiFetch<T>("/telegram/mini-app/" + route, {
    method: "POST",
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

export function TelegramMenu() {
  const { locale } = useTelegramLanguage();
  const copy = telegramMenuCopy[locale];
  const money = (amount: number | string) => formatStorefrontMoney(amount, locale);
  const added = (name: string) => name + (locale === "ru" ? " — в корзине." : " savatga qo‘shildi.");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [botEntry, setBotEntry] = useState(false);
  const [tab, setTab] = useState<"menu" | "cart" | "checkout" | "orders">(
    "menu",
  );
  const [newest, setNewest] = useState<TrackedOrder | null>(null);
  const [focusOrder, setFocusOrder] = useState<TrackedOrder | null>(null);
  const [activeOrder, setActiveOrder] = useState<TrackedOrder | null>(null);
  const [category, setCategory] = useState("");
  const [miniCategory, setMiniCategory] = useState("");
  const selectCategory = (id: string) => {
    if (id !== category) setMiniCategory("");
    setCategory(id);
  };
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  function clearSearch() {
    setQuery("");
    searchRef.current?.focus({ preventScroll: true });
  }
  const [menuMessage, setMenuMessage] = useState("");
  const [contactMessage, setContactMessage] = useState("");
  const categoriesRef = useRef<HTMLElement>(null);
  const menuPosition = useRef({ top: 0, left: 0, productId: "" });
  const [selected, setSelected] = useState<Product | null>(null);
  const [cart, setCartState] = useState<Cart | null>(null);
  const cartRef=useRef<Cart|null>(null);
  const cartRevision=useRef(0);
  const setCart=useCallback((next:Cart|null)=>{cartRevision.current++;cartRef.current=next;setCartState(next);},[]);

  const loading = useRef(false);
  const editingCart = useRef(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartMessage, setCartMessage] = useState("");
  const loadMenu = useCallback(async (keepProduct = false) => {
    if (loading.current) return;
    loading.current = true;
    const revision=cartRevision.current;
    setError("");
    try {
      await loadTelegramBridge(window, document);
      const app = telegram();
      if (!app?.initData) {
        setBotEntry(
          ["mazettofood.uz", "www.mazettofood.uz"].includes(window.location.hostname),
        );
        setError(telegramMenuTextAtEvent().botOnly);
        return;
      }
      setBotEntry(false);
      app.ready();
      app.expand();
      if (!keepProduct) setSelected(null);
      const response = await post<Menu>("menu", { initData: app.initData });
      setMenu(response);
      if(revision===cartRevision.current&&!editingCart.current)setCart(response.cart);
      if (response.linked) setContactMessage("");
      else if (keepProduct)
        setContactMessage(telegramMenuTextAtEvent().phonePending);
      if (keepProduct)
        setSelected(
          (current) =>
            response.products.find(({ id }) => id === current?.id) ?? null,
        );
    } catch (cause) {
      const ui = telegramMenuTextAtEvent();
      const message = cause instanceof Error ? cause.message : ui.menuFailed;
      setError(message === telegramMenuCopy.uz.bridgeError ? ui.bridgeError : message);
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const request = useCallback(
    <T,>(action: string, body: object = {}, signal?: AbortSignal) => {
      const initData = telegram()?.initData;
      if (!initData)
        return Promise.reject(
          new Error(telegramMenuTextAtEvent().openInside),
        );
      return post<T>("checkout/" + action, { initData, ...body }, signal);
    },
    [],
  );

  useEffect(() => {
    if (!menu?.linked || tab === "orders") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    function refresh() {
      clearTimeout(timer);
      controller?.abort();
      if (stopped || document.visibilityState !== "visible" || !navigator.onLine) return;
      const attempt = new AbortController();
      controller = attempt;
      void request<TrackedOrder[]>("active", {}, attempt.signal).then(orders => {
        if (!stopped && !attempt.signal.aborted) setActiveOrder(orders.find(order => {
          const status = trackingStatus({ status: order.statusCode ?? "", type: order.type ?? "PICKUP" });
          return ["NEW", "PREPARING", "READY", "SERVED"].includes(status);
        }) ?? null);
      }).catch(() => { if (!stopped && !attempt.signal.aborted) setActiveOrder(null); }).finally(() => {
        if (!stopped && !attempt.signal.aborted) timer = setTimeout(refresh, 15_000);
      });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); window.removeEventListener("offline", refresh); };
  }, [menu?.linked, request, tab]);

  function openOrderHistory(order?: TrackedOrder) {
    if (cartBusy) return;
    rememberMenu();
    setMenuMessage("");
    setFocusOrder(order ?? null);
    setTab("orders");
    setSelected(null);
  }

  function loadProfile(signal: AbortSignal) {
    const initData = telegram()?.initData;
    if (!initData) return Promise.reject(new Error("Telegram session required"));
    return post<TelegramProfileData | null>("profile", { initData }, signal);
  }

  function rememberMenu(productId = "") {
    if (tab === "menu" && !selected)
      menuPosition.current = {
        top: window.scrollY,
        left: categoriesRef.current?.scrollLeft ?? 0,
        productId,
      };
  }

  const showMenu = useCallback(() => {
    setTab("menu");
    setSelected(null);
  }, []);
  const productReturn = useRef<"menu" | "cart">("menu");
  const closeProduct = useCallback(() => {
    setTab(productReturn.current);
    setSelected(null);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const frame = window.requestAnimationFrame(() => {
      if (tab === "menu" && !selected) {
        const { top, left, productId } = menuPosition.current;
        if (categoriesRef.current) categoriesRef.current.scrollLeft = left;
        if (productId)
          document
            .getElementById("telegram-product-" + productId)
            ?.focus({ preventScroll: true });
        window.scrollTo({ top, behavior: "instant" });
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab, selected, menu]);

  const appRef = usePageScrollChrome(selected ? "product:" + selected.id : tab, menu);
  const keyboardOpen = useCheckoutKeyboard();

  useEffect(() => {
    if (tab === "checkout" || (tab === "menu" && !selected)) return;
    const button = telegram()?.BackButton;
    if (!button) return;
    const goBack = () => {
      if (tab === "orders") {
        const openDialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1);
        if (openDialog) { openDialog.dispatchEvent(new Event("cancel",{cancelable:true})); return; }
        const detailBack=document.querySelector<HTMLButtonElement>("[data-order-detail-back]");
        if (detailBack) { detailBack.click(); return; }
      }
      if (selected) closeProduct(); else showMenu();
    };
    button.onClick(goBack);
    button.show();
    return () => {
      button.offClick(goBack);
      button.hide();
    };
  }, [tab, selected, showMenu, closeProduct]);

  async function openCart() {
    const initData = telegram()?.initData;
    if (!initData || editingCart.current) return;
    rememberMenu();
    setMenuMessage("");
    setTab("cart");
    setSelected(null);
    if (!menu?.linked) return;
    editingCart.current = true;
    setCartBusy(true);
    setCartMessage("");
    try {
      setCart(await post<Cart>("cart/view", { initData }));
    } catch (cause) {
      setCartMessage(
        cause instanceof Error ? cause.message : copy.cartFailed,
      );
    } finally {
      editingCart.current = false;
      setCartBusy(false);
    }
  }

  function openProduct(product: Product, from: "menu" | "cart" = "menu") {
    if (editingCart.current) return;
    productReturn.current = from;
    rememberMenu(product.id);
    setMenuMessage("");
    setTab("menu");
    setSelected(product);
  }

  async function quickAdd(product: Product, item?: Cart["items"][number], surface: "menu" | "cart" = "menu") {
    const setFeedback = surface === "cart" ? setCartMessage : setMenuMessage;
    if (editingCart.current) return false;
    const initData = telegram()?.initData;
    if (!initData) return false;
    // Quick add never opens the product or guesses a size/required extra.
    if (!menu?.linked || !hasPlainChoice(product)) return false;
    const current=cartRef.current?.items.find(row=>row.productId===product.id&&!row.modifiers?.length);
    if (current || item) return changeQuantity(current??item!, "inc", surface);
    editingCart.current = true;
    setCartBusy(true);
    setFeedback("");
    try {
      const next = await post<Cart>("cart", {
        initData,
        operationKey: crypto.randomUUID(),
        productId: product.id,
        revision: product.revision,
        variantId: product.variants[0]?.id ?? null,
        quantity: 1,
        modifiers: [],
      });
      setCart(next);
      setFeedback(added(product.name));return true;
    } catch (cause) {
      setFeedback(cause instanceof Error ? cause.message : copy.addFailed);
      // Resync before another add if the response was lost after a successful write.
      try {
        setCart(await post<Cart>("cart/view", { initData }));
      } catch {
        // Keep the original error visible. The cart tab can be refreshed.
      }
      return false;
    } finally {
      editingCart.current = false;
      setCartBusy(false);
    }
  }

  async function changeQuantity(
    item: Cart["items"][number],
    operation: CartAction,
    surface: "cart" | "menu" = "cart",
  ) {
    const initData = telegram()?.initData;
    if (!initData || editingCart.current) return false;
    const original=cartRef.current;
    const actual=original?.items.find(row=>row.id===item.id);
    if(!original||!actual||(operation==="inc"&&actual.quantity>=99))return false;
    editingCart.current = true;
    setCartBusy(true);
    const setMessage = surface === "cart" ? setCartMessage : setMenuMessage;
    setMessage("");
    const optimistic=optimisticCartChange(original,actual.id,operation);
    if(optimistic)setCart(optimistic);
    try {
      const next = await post<Cart & { changed: boolean }>("cart/quantity", {
        initData,
        itemId: actual.id,
        operation,
        expected: actual.quantity,
      });
      setCart(next);
      if (!next.changed) setMessage(copy.cartRetry);
      return next.changed;
    } catch (cause) {
      setCart(original);
      setMessage(cause instanceof Error ? cause.message : copy.cartChangeFailed);
      try {setCart(await post<Cart>("cart/view",{initData}));}catch{/* Keep confirmed prior value and error. */}
      return false;
    } finally {
      editingCart.current = false;
      setCartBusy(false);
    }
  }

  const linkPhone = () => {
    const app = telegram();
    setContactMessage("");
    if (app?.requestContact) {
      try {
        app.requestContact((shared) => {
          if (shared) {
            setContactMessage(copy.phoneSent);
            void loadMenu(true);
          } else {
            setContactMessage(
              copy.phoneDeclined,
            );
          }
        });
        return;
      } catch {
        // Some older Telegram versions expose the function but reject it.
      }
    }
    if (app?.openTelegramLink) {
      app.openTelegramLink(menu?.botLink ?? "https://t.me/mazettofoodbot");
      setContactMessage(
        copy.phoneBot,
      );
    } else {
      setContactMessage(
        copy.phoneFallback,
      );
    }
  };

  function contactPrompt(reason: string) {
    return (
      <div className={styles.contactPrompt}>
        <p>{reason}</p>
        <div className={styles.actionRow}>
          <button className={styles.primary} type="button" onClick={linkPhone}>
            {copy.linkPhone}
          </button>
          <button
            className={styles.secondary}
            type="button"
            onClick={() => void loadMenu(true)}
          >
            {copy.refresh}
          </button>
        </div>
        {contactMessage && <p role="status">{contactMessage}</p>}
      </div>
    );
  }

  const categories = useMemo(
    (): Category[] => menu?.categories
      ?? [...new Map(menu?.products.map((product) => [product.category.id, product.category])).values()],
    [menu?.categories, menu?.products],
  );
  const activeCategory = categories.some(({ id }) => id === category)
    ? category
    : "";
  const miniCategories = categories.find(({ id }) => id === activeCategory)?.miniCategories ?? [];
  const activeMiniCategory = miniCategories.some(({ id }) => id === miniCategory) ? miniCategory : "";
  const catalogVisible = tab === "menu" && !selected;
  const search = catalogVisible ? normalizeMenuSearch(query) : "";
  const products =
    (catalogVisible
      ? menu?.products.filter(
          (product) =>
            (!activeCategory || activeCategory === product.category.id) &&
            (!activeMiniCategory || activeMiniCategory === product.miniCategoryId) &&
            matchesMenuSearch(menuSearchIndex(product), search),
        )
      : undefined) ?? [];
  const itemsByProduct = useMemo(() => {
    const mapped = new Map<string, Cart["items"]>();
    for (const item of (catalogVisible ? cart?.items : null) ?? []) {
      if (!item.productId) continue;
      const items = mapped.get(item.productId) ?? [];
      items.push(item);
      mapped.set(item.productId, items);
    }
    return mapped;
  }, [catalogVisible, cart?.items]);
  const productImages = useMemo(
    () => new Map(menu?.products.map(({ id, imageUrl }) => [id, imageUrl])),
    [menu?.products],
  );
  const cartSuggestions = useMemo(
    () => tab === "cart" && menu?.linked && menu.categories
      ? selectTelegramCartSuggestions(menu.products, cart?.items ?? [], menu.categories)
      : [],
    [tab, menu, cart?.items],
  );
  const itemCount =
    cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;

  return (
    <main ref={appRef}
      data-journey-stage={tab}
      data-keyboard-open={keyboardOpen || undefined}
      data-catalog-view={tab === "menu" && !selected || undefined}
      data-catalog-docked={tab === "menu" && !selected && itemCount > 0}
      className={styles.app}
      data-product-view={tab === "menu" && !!selected}
    >
      <header className={styles.header}>
        <Image
          src="/brand/mazetto-food-logo.webp"
          width={114}
          height={50}
          alt="Mazetto Food"
          priority
        />
        {menu && (
          <nav className={styles.tabs} aria-label={copy.navigation}>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "menu"}
              onClick={showMenu}
            >
              {copy.menu}
            </button>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "cart" || tab === "checkout"}
              onClick={openCart}
            >
              {copy.cart} · {itemCount}
            </button>
          </nav>
        )}
        {menu && (
          <TelegramProfile linked={menu.linked} botLink={menu.botLink} onOpenOrders={()=>openOrderHistory()} ordersDisabled={cartBusy} loadProfile={loadProfile} />
        )}
      </header>

      {!menu ? (
        <section className={styles.panel} aria-live="polite">
          <h1>{copy.menuTitle}</h1>
          <p>{error || copy.loading}</p>
          {botEntry ? (
            <div className={styles.actionRow}>
              <a className={styles.primary} href="https://t.me/mazettofoodbot">
                {copy.openBot}
              </a>
              <a className={styles.secondary} href={locale === "ru" ? "/ru/menu" : "/menu"}>
                {copy.siteMenu}
              </a>
            </div>
          ) : (
            error && (
              <button
                className={styles.secondary}
                type="button"
                onClick={() => void loadMenu()}
              >
                {copy.retry}
              </button>
            )
          )}
        </section>
      ) : (
        <>
          {error && (
            <p className={styles.notice} role="alert">
              {error}{" "}
              <button
                className={styles.secondary}
                type="button"
                onClick={() => void loadMenu()}
              >
                {copy.refresh}
              </button>
            </p>
          )}
          {menu.linked && activeOrder && tab === "menu" && !selected && (
            <button type="button" className={styles.liveOrderCard} onClick={()=>openOrderHistory(activeOrder)} disabled={cartBusy}>
              <span className={styles.liveOrderIcon}><PackageCheck size={23} aria-hidden="true" /></span>
              <span><strong>{trackingLabel(activeOrder.statusCode ?? activeOrder.status, activeOrder.type ?? "PICKUP", locale)}</strong>
                <small>{locale === "ru" ? "Заказ" : "Buyurtma"} · {activeOrder.number}</small></span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          )}
          {tab === "checkout" ? (
            <TelegramCheckout
              request={request}
              locateDevice={locateInTelegram}
              allowSetComparison={new Set(cart?.items.map(({ productId }) => productId).filter(Boolean)).size >= 2
                && Boolean(cart?.items.every(({ productId, quantity, modifiers }) => productId && Number.isSafeInteger(quantity) && !modifiers?.length))}
              onBack={openCart}
              onComplete={(order) => {
                setNewest(order);
                setFocusOrder(order);
                setActiveOrder(order);
                setCart(null);
                setTab("orders");
              }}
            />
          ) : tab === "orders" ? (
            menu.linked ? (
              <TelegramOrders request={request} newest={newest} focusOrder={focusOrder} onBrowse={showMenu} onActiveOrderChange={setActiveOrder} />
            ) : (
              <section className={styles.panel}>
                <h1>{copy.orders}</h1>
                {contactPrompt(
                  copy.linkOrders,
                )}
              </section>
            )
          ) : tab === "cart" ? (
            <section aria-labelledby="telegram-cart-title" className={styles.panel + " " + styles.actionPanel} data-action-docked={itemCount > 0}>
              <div className={styles.cartHeader}>
                <button type="button" className={styles.roundIcon} aria-label={copy.productBack} onClick={showMenu}>
                  <ArrowLeft size={20} aria-hidden="true" />
                </button>
                <h1 id="telegram-cart-title">{copy.cart}</h1>
                <ShoppingBag size={19} aria-hidden="true" />
              </div>
              {cartMessage && <p role="status">{cartMessage}</p>}
              {!menu.linked
                ? contactPrompt(
                    copy.linkCart,
                  )
                : !itemCount &&
                  !cartBusy &&
                  !cartMessage && (
                    <div className={styles.contactPrompt}>
                      <p>{copy.cartEmpty}</p>
                      <button
                        className={styles.primary}
                        type="button"
                        onClick={showMenu}
                      >
                        {copy.browseMenu}
                      </button>
                    </div>
                  )}
              {cartBusy && <p role="status">{copy.cartLoading}</p>}
              {!!itemCount && (
                <>
                  <ul className={styles.cartList}>
                    {cart?.items.map((item) => (
                      <li key={item.id} className={styles.cartLine}>
                        <CartThumbnail
                          key={item.productId ? productImages.get(item.productId) : undefined}
                          src={item.productId ? productImages.get(item.productId) : undefined}
                        />
                        <div className={styles.cartDetails}>
                          <strong>
                            {item.name}
                            {customerCartVariantLabel(item.variant, locale) ? " · " + customerCartVariantLabel(item.variant, locale) : ""}
                          </strong>
                          {item.modifiers && item.modifiers.length > 0 && (
                            <ul
                              className={styles.modifierList}
                              aria-label={copy.selectedAddons}
                            >
                              {item.modifiers.map((modifier, index) => (
                                <li key={index}>
                                  {modifier.name}
                                  {modifier.quantity > 1
                                    ? " × " + modifier.quantity
                                    : ""}
                                  {Number(modifier.price) > 0
                                    ? " · " + money(modifier.price)
                                    : ""}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div className={styles.cartLineFooter}>
                          {item.lineTotal != null &&
                            Number.isFinite(Number(item.lineTotal)) && (
                              <span className={styles.linePrice}>
                                {money(item.lineTotal)}
                              </span>
                            )}
                          <fieldset
                            className={styles.cartActions}
                            aria-label={item.name}
                          >
                            <Stepper
                              label={locale === "ru" ? item.name : item.name + " soni"}
                              value={item.quantity}
                              min={0}
                              max={99}
                              pending={cartBusy}
                              onChange={(value) =>
                                changeQuantity(
                                  item,
                                  value > item.quantity ? "inc" : "dec",
                                )
                              }
                            />
                            <button
                              type="button"
                              className={styles.cartRemove}
                              disabled={cartBusy}
                              aria-label={locale === "ru" ? "Удалить из корзины: " + item.name : item.name + "ni savatdan o‘chirish"}
                              onClick={() => void changeQuantity(item, "remove")}
                            >
                              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"
                                fill="none" stroke="currentColor" strokeWidth="1.6"
                                strokeLinecap="round" strokeLinejoin="round">
                                <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5" />
                              </svg>
                            </button>
                          </fieldset>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {cartSuggestions.length > 0 && (
                    <aside className={styles.cartSuggestions} aria-labelledby="telegram-cart-suggestions">
                      <h2 id="telegram-cart-suggestions">{copy.cartSuggestions}</h2>
                      {groupCartSuggestions(cartSuggestions).map(({ category, products: options }) => (
                        <section key={category.id}>
                          <h3>{telegramCategoryName(categories.find(({ id }) => id === category.id) ?? category, locale)}</h3>
                          <ul data-suggestion-columns={options.length===2?"2":options.length===1?"1":"3"}>
                            {options.map((product) => (
                              <li key={product.id}>
                                <div className={styles.suggestionPhoto}>
                                  <button type="button" className={styles.suggestionOpen} onClick={() => openProduct(product, "cart")}>
                                    <CartThumbnail key={product.imageUrl} src={product.imageUrl} tile />
                                    <span className={styles.srOnly}>{product.name}</span>
                                  </button>
                                  <button type="button" className={styles.suggestionAdd + " mz-compact-control"} data-compact-control="add"
                                    disabled={cartBusy} aria-label={copy.add + ": " + product.name}
                                    onClick={() => void quickAdd(product, undefined, "cart")}>+</button>
                                </div>
                                <div>
                                  <small>{money(telegramSuggestionPrice(product)!)}</small>
                                  <strong>{product.name}</strong>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ))}
                    </aside>
                  )}
                  <div className={`${styles.actionDock} ${styles.actionDockWithTotal}`}>
                    <div className={styles.actionTotal}>
                      <span>{locale === "ru" ? "Товары" : "Mahsulotlar jami"}</span>
                      <strong>{money(cart?.total ?? 0)}</strong>
                    </div>
                    <button
                      className={styles.primary}
                      type="button"
                      disabled={cartBusy}
                      onClick={() => setTab("checkout")}
                    >
                      <span>{locale === "ru" ? "К оплате" : "To‘lovga"}</span><ArrowRight size={19} aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
            </section>
          ) : selected ? (
            <ProductForm
              key={selected.id}
              product={selected}
              linked={menu.linked}
              suggestions={menu.linked && menu.categories
                ? selectTelegramCartSuggestions(menu.products, [{ productId: selected.id }, ...(cart?.items ?? []).map(({ productId, id }) => ({ productId: productId ?? id }))], menu.categories)
                : []}
              suggestedBusy={cartBusy}
              suggestedFeedback={menuMessage}
              onSuggestion={(product) => void quickAdd(product)}
              backLabel={productReturn.current === "cart" ? (locale === "ru" ? "В корзину" : "Savatga qaytish") : copy.productBack}
              onBack={closeProduct}
              onRefresh={() => void loadMenu()}
              contactPrompt={
                !menu.linked
                  ? contactPrompt(
                      copy.linkAdd,
                    )
                  : null
              }
              onAdded={(next) => {
                setCart(next);
                if (productReturn.current === "cart") setCartMessage(added(selected.name));
                else setMenuMessage(added(selected.name));
                closeProduct();
              }}
            />
          ) : (
            <>
              <h1 className={styles.visuallyHidden}>{copy.menu}</h1>
              <SearchFrame className={styles.motionSearch} cancel={{
                label: locale === "ru" ? "Отмена" : "Bekor",
                accessibleLabel: copy.clear,
                onClick: (event) => {
                  setQuery("");
                  searchRef.current?.blur();
                  event.currentTarget.blur();
                },
              }}>
                <input
                  aria-label={copy.search}
                  autoComplete="off"
                  enterKeyHint="search"
                  type="search"
                  placeholder={copy.search}
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </SearchFrame>
              <nav
                ref={categoriesRef}
                className={styles.categories}
                aria-label={copy.categories}
              >
                <button
                  type="button"
                  aria-pressed={!activeCategory}
                  onClick={() => selectCategory("")}
                >
                  {copy.all}
                </button>
                {categories.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activeCategory === item.id}
                    onClick={() => selectCategory(item.id)}
                  >
                    {item.code && <CatalogCategoryIcon code={item.code} className={styles.categoryIcon ?? ""} />}
                    {telegramCategoryName(item, locale)}
                  </button>
                ))}
              </nav>
              {miniCategories.length > 0 && (
                <nav key={activeCategory} className={`${styles.categories} ${styles.miniCategories}`} aria-label={copy.miniCategories}>
                  <button type="button" aria-pressed={!activeMiniCategory} onClick={() => setMiniCategory("")}>
                    {copy.allMini}
                  </button>
                  {miniCategories.map((item) => (
                    <button type="button" key={item.id} aria-pressed={activeMiniCategory === item.id}
                      onClick={() => setMiniCategory(item.id)}>
                      <CatalogCategoryIcon code={item.icon} className={styles.categoryIcon ?? ""} />
                      {item.name}
                    </button>
                  ))}
                </nav>
              )}
              {query.trim() && products.length ? <p className={styles.searchResultCount} aria-live="polite">{locale === "ru" ? "Найдено:" : "Topildi:"} {products.length}</p> : null}
              {!products.length && (
                <div className={styles.contactPrompt}>
                  <p role="status">
                    {menu.products.length
                      ? copy.noResults
                      : copy.noMenuItems}
                  </p>
                  {!!menu.products.length && !query && (
                    <button
                      className={styles.secondary}
                      type="button"
                      onClick={() => {
                        selectCategory("");
                        clearSearch();
                      }}
                    >
                      {copy.seeAll}
                    </button>
                  )}
                </div>
              )}
              <div className={styles.grid}>
                {products.map((product) => {
                  const items = itemsByProduct.get(product.id) ?? [];
                  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
                  const hasPlain = hasPlainChoice(product);
                  const baseLine = hasPlain ? items.find((item) => !item.modifiers?.length) : undefined;
                  const decreaseLine = baseLine ?? (items.length === 1 ? items[0] : undefined);
                  const canQuickAdd = hasPlain && menu.linked && (baseLine?.quantity ?? 0) < 99;
                  const detailsId = "telegram-product-options-" + product.id;
                  const productPrice = money(product.variants.length
                    ? Math.min(...product.variants.map((variant) => variant.price))
                    : product.price);
                  const drinkCategory = categories.find(category => category.id === product.category.id)?.code;
                  const drinkTitle = splitDrinkTitleVolume(product.name, drinkCategory);
                  return (
                    <article className={styles.card} key={product.id}>
                      <button
                        className={styles.cardOpen}
                        id={"telegram-product-" + product.id}
                        type="button"
                        aria-disabled={cartBusy}
                        onClick={() => openProduct(product)}
                      >
                        <div className={styles.cardMedia} data-drink-photo={drinkCategory === "DRINKS" || undefined}>
                          {product.imageUrl && (
                            <CatalogPhoto key={product.imageUrl} src={product.imageUrl} />
                          )}
                        </div>
                        <strong>
                          {product.variants.length > 1 ? (locale === "ru" ? "от " + productPrice : productPrice + "dan") : productPrice}
                        </strong>
                        <span className={styles.cardName}>
                          {drinkTitle ? <>{drinkTitle.name}{drinkTitle.separator}<span className={styles.cardVolume}>{drinkTitle.volume}</span></> : product.name}
                        </span>
                        {!hasPlain && <small id={detailsId} className={styles.cardDetailHint}>
                          {locale === "ru" ? "Нажмите на товар, чтобы настроить" : "Sozlash uchun mahsulotni bosing"}
                        </small>}
                      </button>
                      <div className={styles.cardMediaOverlay}>
                        <div className={styles.cardStepper} role="group"
                          aria-label={telegramQuantityLabel(product.name, locale)}
                          data-quantity={quantity > 0 || undefined}>
                          <HoldButton
                            type="button" className={styles.cardMinus + " mz-compact-control"} data-compact-control="step"
                            disabled={!menu.linked || !decreaseLine} pending={cartBusy}
                            aria-label={telegramQuantityLabel(product.name, locale, "dec")}
                            onStep={() => decreaseLine ? changeQuantity(decreaseLine,"dec","menu") : false}
                          >−</HoldButton>
                          <output aria-live="polite" aria-label={locale === "ru" ? product.name + ": в корзине" : product.name + " savatdagi miqdori"}><QuantityDigits value={quantity}/></output>
                          <HoldButton
                            type="button" className={styles.cardPlus + " mz-compact-control"} data-compact-control="add"
                            disabled={!canQuickAdd} pending={cartBusy}
                            aria-label={telegramQuantityLabel(product.name, locale, "inc")}
                            aria-describedby={!hasPlain ? detailsId : undefined}
                            onStep={() => quickAdd(product,baseLine)}
                          >+</HoldButton>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
              {(!!itemCount || menuMessage) && (
                <div
                  className={`${styles.menuCartBar}${itemCount ? " " + styles.actionDock : ""}`}
                  data-menu-notice={Boolean(menuMessage)}
                >
                  <p role="status">{menuMessage}</p>
                  {!!itemCount && (
                    <button
                      className={styles.primary}
                      type="button"
                      onClick={openCart}
                      aria-label={copy.openCart + " · " + formatStorefrontProductCount(itemCount, locale) + " · " + money(cart?.total ?? 0)}
                    >
                      <strong>{money(cart?.total ?? 0)}</strong><ShoppingBag size={20} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}

function ProductForm({
  product,
  linked,
  suggestions,
  suggestedBusy,
  suggestedFeedback,
  onSuggestion,
  backLabel,
  onBack,
  onRefresh,
  onAdded,
  contactPrompt,
}: {
  product: Product;
  linked: boolean;
  suggestions: Product[];
  suggestedBusy: boolean;
  suggestedFeedback: string;
  onSuggestion: (product: Product) => void;
  backLabel: string;
  onBack: () => void;
  onRefresh: () => void;
  onAdded: (cart: Cart) => void;
  contactPrompt: React.ReactNode;
}) {
  const { locale } = useTelegramLanguage();
  const copy = telegramMenuCopy[locale];
  const money = (amount: number | string) => formatStorefrontMoney(amount, locale);
  const [variant, setVariant] = useState(product.variants[0]?.id ?? null);
  const [quantity, setQuantity] = useState(1);
  const [extras, setExtras] = useState(() =>
    Object.fromEntries(product.modifiers.map((item) => [item.id, item.min])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const pending = useRef(false);
  const variantPrice =
    product.variants.find((option) => option.id === variant)?.price ??
    product.price;
  const total =
    (variantPrice +
      product.modifiers.reduce(
        (sum, item) => sum + item.price * (extras[item.id] ?? 0),
        0,
      )) *
    quantity;

  async function add() {
    const app = telegram();
    if (pending.current || !app?.initData) return;
    pending.current = true;
    request.current ??= crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      onAdded(
        await post<Cart>("cart", {
          initData: app.initData,
          operationKey: request.current,
          productId: product.id,
          revision: product.revision,
          variantId: variant,
          quantity,
          modifiers: Object.entries(extras).map(([modifierId, count]) => ({
            modifierId,
            quantity: count,
          })),
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy.addFailed);
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  return (
    <section className={`${styles.panel} ${styles.productPanel}`} data-floating-add={linked} data-add-error={!!error}>
      <div className={styles.productMedia} data-has-photo={!!product.imageUrl}>
        {product.imageUrl && (
          <CatalogPhoto key={product.imageUrl} src={product.imageUrl} detail />
        )}
        <button
          className={`${styles.secondary} ${styles.productBack}`}
          type="button"
          onClick={onBack}
          disabled={busy}
        >
          {backLabel}
        </button>
      </div>
      <h1>{product.name}</h1>
      {product.description && (
        <p className={styles.productDescription}>{product.description}</p>
      )}
      <fieldset disabled={busy}>
        {product.variants.length > 1 && (
          <div className={`${styles.options} ${styles.productVariants}`} role="group" aria-label={copy.variants}>
            {product.variants.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={variant === item.id}
                onClick={() => {
                  request.current = null;
                  setVariant(item.id);
                }}
              >
                <span>{item.name}</span> <small>{money(item.price)}</small>
              </button>
            ))}
          </div>
        )}
        <ProductAddons
          addons={product.modifiers}
          quantities={extras}
          onChange={(id, count) => {
            request.current = null;
            setExtras((current) => ({ ...current, [id]: count }));
          }}
          formatPrice={money}
        />
      </fieldset>
      {contactPrompt}
      {(suggestions.length > 0 || Boolean(suggestedFeedback)) && (
        <aside className={styles.cartSuggestions} aria-labelledby="telegram-product-suggestions">
          <h2 id="telegram-product-suggestions">{copy.cartSuggestions}</h2>
          {suggestedFeedback && <p role="status">{suggestedFeedback}</p>}
          <ul>
            {suggestions.map((item) => (
              <li key={item.id}>
                <div className={styles.suggestionPhoto}>
                  <CartThumbnail src={item.imageUrl} tile />
                  <button type="button" className={styles.suggestionAdd + " mz-compact-control"} data-compact-control="add"
                    disabled={busy || suggestedBusy} aria-label={copy.add + ": " + item.name} onClick={() => onSuggestion(item)}>+</button>
                </div>
                <div><small>{money(telegramSuggestionPrice(item)!)}</small><strong>{item.name}</strong></div>
              </li>
            ))}
          </ul>
        </aside>
      )}
      <div className={styles.productDock}>
        {error && (
          <div className={styles.productAddError} role="alert">
            {error}{" "}
            <button
              className={styles.secondary}
              type="button"
              onClick={onRefresh}
            >
              {copy.refreshMenu}
            </button>
          </div>
        )}
        <div className={styles.productDockTotal}>
          <span>{product.name}</span><strong>{money(total)}</strong>
        </div>
        <div className={styles.productDockActions}>
          <Stepper
            label={copy.amount} value={quantity} min={1} max={99}
            disabled={busy}
            onChange={(count) => { request.current = null; setQuantity(count); }}
          />
          <button
            className={styles.primary + " " + styles.productAdd}
            aria-label={busy ? copy.adding : copy.add + " · " + money(total)}
            type="button" disabled={!linked || busy || suggestedBusy} onClick={add}
          >{busy ? copy.adding : copy.add}</button>
        </div>
      </div>
    </section>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  disabled = false,
  pending = false,
}: {
  label: string;
  disabled?: boolean;
  pending?:boolean;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void|boolean|Promise<void|boolean>;
}) {
  const { locale } = useTelegramLanguage();
  return (
    <div className={styles.stepper}>
      <HoldButton
        type="button"
        className="mz-compact-control"
        data-compact-control="step"
        aria-label={locale === "ru" ? label + ": уменьшить" : label + " kamaytirish"}
        disabled={disabled || value <= min}
        pending={pending} onStep={() => onChange(value - 1)}
      >
        −
      </HoldButton>
      <output aria-label={label}><QuantityDigits value={value}/></output>
      <HoldButton
        type="button"
        className="mz-compact-control"
        data-compact-control="step"
        aria-label={locale === "ru" ? label + ": увеличить" : label + " oshirish"}
        disabled={disabled || value >= max}
        pending={pending} onStep={() => onChange(value + 1)}
      >
        +
      </HoldButton>
    </div>
  );
}
