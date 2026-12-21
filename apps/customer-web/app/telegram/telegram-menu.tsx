"use client";

import Image from "next/image";
import { formatStorefrontMoney, formatStorefrontProductCount } from "@/lib/storefront-format.mjs";
import { groupCartSuggestions, selectTelegramCartSuggestions, telegramSuggestionPrice } from "@/lib/cart-suggestions.mjs";
import { useTelegramLanguage } from "./telegram-locale";
import { telegramCategoryName, telegramMenuCopy, telegramMenuTextAtEvent, telegramQuantityLabel } from "./telegram-menu-copy";
import { CatalogCategoryIcon } from "../../../../packages/ui/src/catalog-category-icon";
import type { Category } from "@/lib/types";
import { ProductAddons } from "@/components/product-addons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useCheckoutKeyboard } from "@/lib/use-checkout-keyboard";
import { createMediaRemotePattern } from "@/lib/media-remote-pattern.mjs";
import { loadTelegramBridge } from "@/lib/telegram-sdk.mjs";
import type { DeliveryPoint } from "@/lib/delivery-location";
import { trackingLabel } from "@/lib/order-tracking";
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
type CartAction = "dec" | "inc" | "remove";
type Menu = {
  products: Product[];
  categories?: Category[];
  linked: boolean;
  botLink: string | null;
  cart: Cart | null;
};

function searchText(value: string) {
  return value
    .toLocaleLowerCase("uz")
    .normalize("NFKC")
    .replace(/[‘’ʻʼ`']/g, "")
    .trim();
}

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

function CartThumbnail({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  const image = src && !failed ? optimizedCatalogSource(src) : null;
  return (
    <span className={styles.cartThumbnail} aria-hidden="true">
      {image ? (
        <Image src={image} width={56} height={56} alt="" loading="lazy"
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

// Only toggle the bars at the start and end of vertical scrolling.
function usePageScrollChrome(view: string, menu: Menu | null) {
  const appRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const app = appRef.current;
    if (!app || !menu) return;
    let lastY = window.scrollY;
    let idle: number | undefined;
    let scrolling = false;
    function reveal() {
      window.clearTimeout(idle);
      if (!scrolling) return;
      scrolling = false;
      app?.removeAttribute("data-page-scrolling");
    }
    function onScroll() {
      const y = window.scrollY;
      if (y === lastY) return;
      lastY = y;
      if (!scrolling) {
        scrolling = true;
        app?.setAttribute("data-page-scrolling", "");
      }
      window.clearTimeout(idle);
      idle = window.setTimeout(reveal, 150);
    }
    // Start after the initial scroll restoration for this view.
    const frame = window.requestAnimationFrame(() => {
      lastY = window.scrollY;
      window.addEventListener("scroll", onScroll, { passive: true });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      reveal();
    };
  }, [view, menu]);
  return appRef;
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
  const [cart, setCart] = useState<Cart | null>(null);
  const loading = useRef(false);
  const editingCart = useRef(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartMessage, setCartMessage] = useState("");
  const loadMenu = useCallback(async (keepProduct = false) => {
    if (loading.current) return;
    loading.current = true;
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
      setCart(response.cart);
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

  function openOrderHistory() {
    if (cartBusy) return;
    rememberMenu();
    setMenuMessage("");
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
    button.onClick(showMenu);
    button.show();
    return () => {
      button.offClick(showMenu);
      button.hide();
    };
  }, [tab, selected, showMenu]);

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

  function openProduct(product: Product) {
    if (editingCart.current) return;
    rememberMenu(product.id);
    setMenuMessage("");
    setSelected(product);
  }

  async function quickAdd(product: Product, item?: Cart["items"][number], surface: "menu" | "cart" = "menu") {
    const setFeedback = surface === "cart" ? setCartMessage : setMenuMessage;
    if (editingCart.current) return;
    const initData = telegram()?.initData;
    if (!initData) return;
    // Never silently pick a size or extras, even when a configured line exists.
    if (!menu?.linked || product.variants.length > 1 || product.modifiers.length) {
      openProduct(product);
      return;
    }
    if (item) {
      await changeQuantity(item, "inc", "menu");
      return;
    }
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
      setFeedback(added(product.name));
    } catch (cause) {
      setFeedback(cause instanceof Error ? cause.message : copy.addFailed);
      // Resync before another add if the response was lost after a successful write.
      try {
        setCart(await post<Cart>("cart/view", { initData }));
      } catch {
        // Keep the original error visible. The cart tab can be refreshed.
      }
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
    if (!initData || editingCart.current) return;
    editingCart.current = true;
    setCartBusy(true);
    const setMessage = surface === "cart" ? setCartMessage : setMenuMessage;
    setMessage("");
    try {
      const next = await post<Cart & { changed: boolean }>("cart/quantity", {
        initData,
        itemId: item.id,
        operation,
        expected: item.quantity,
      });
      setCart(next);
      if (!next.changed)
        setMessage(copy.cartRetry);
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : copy.cartChangeFailed,
      );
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
  const search = catalogVisible ? searchText(query) : "";
  const products =
    (catalogVisible
      ? menu?.products.filter(
          (product) =>
            (!activeCategory || activeCategory === product.category.id) &&
            (!activeMiniCategory || activeMiniCategory === product.miniCategoryId) &&
            (!search || searchText(product.name).includes(search)),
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
      data-keyboard-open={keyboardOpen || undefined}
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
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "orders"}
              onClick={openOrderHistory}
            >
              {copy.orders}
            </button>
          </nav>
        )}
        {menu && (
          <TelegramProfile linked={menu.linked} botLink={menu.botLink} onOpenOrders={openOrderHistory} ordersDisabled={cartBusy} loadProfile={loadProfile} />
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
          {menu.linked && activeOrder && ((tab === "menu" && !selected) || tab === "cart") && (
            <button type="button" className={styles.liveOrderCard} onClick={openOrderHistory} disabled={cartBusy}>
              <span>
                <strong>{locale === "ru" ? "Ваш заказ" : "Buyurtmangiz"} · {activeOrder.number}</strong>
                <small>{locale === "ru" ? "Последний известный статус" : "Oxirgi ma’lum holat"}</small>
                <span>{activeOrder.statusCode || locale === "ru"
                  ? trackingLabel(activeOrder.statusCode ?? activeOrder.status, activeOrder.type ?? "PICKUP", locale)
                  : activeOrder.status}</span>
              </span>
              <span aria-hidden="true">›</span>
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
                setActiveOrder(order);
                setCart(null);
                setTab("orders");
              }}
            />
          ) : tab === "orders" ? (
            menu.linked ? (
              <TelegramOrders request={request} newest={newest} onBrowse={showMenu} onActiveOrderChange={setActiveOrder} />
            ) : (
              <section className={styles.panel}>
                <h1>{copy.orders}</h1>
                {contactPrompt(
                  copy.linkOrders,
                )}
              </section>
            )
          ) : tab === "cart" ? (
            <section className={`${styles.panel} ${styles.actionPanel}`} data-action-docked={itemCount > 0}>
              <h1>{copy.cart}</h1>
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
                            {item.variant ? " · " + item.variant : ""}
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
                          {item.lineTotal != null &&
                            Number.isFinite(Number(item.lineTotal)) && (
                              <span className={styles.linePrice}>
                                {money(item.lineTotal)}
                              </span>
                            )}
                          <fieldset
                            className={styles.cartActions}
                            disabled={cartBusy}
                            aria-label={item.name}
                          >
                            <Stepper
                              label={locale === "ru" ? item.name : item.name + " soni"}
                              value={item.quantity}
                              min={0}
                              max={99}
                              onChange={(value) =>
                                void changeQuantity(
                                  item,
                                  value > item.quantity ? "inc" : "dec",
                                )
                              }
                            />
                            <button
                              type="button"
                              className={styles.cartRemove}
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
                          <ul>
                            {options.map((product) => (
                              <li key={product.id}>
                                <CartThumbnail key={product.imageUrl} src={product.imageUrl} />
                                <div>
                                  <strong>{product.name}</strong>
                                  <small>{money(telegramSuggestionPrice(product)!)}</small>
                                </div>
                                <button type="button" className="mz-compact-control" data-compact-control="add"
                                  disabled={cartBusy} aria-label={copy.add + ": " + product.name}
                                  onClick={() => void quickAdd(product, undefined, "cart")}>+</button>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ))}
                    </aside>
                  )}
                  <div className={`${styles.actionDock} ${styles.actionDockWithTotal}`}>
                    <div className={styles.actionTotal}>
                      <span>{copy.total}</span>
                      <strong>{money(cart?.total ?? 0)}</strong>
                    </div>
                    <button
                      className={styles.primary}
                      type="button"
                      disabled={cartBusy}
                      onClick={() => setTab("checkout")}
                    >
                      {copy.continueOrder}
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
              onBack={showMenu}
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
                setMenuMessage(added(selected.name));
                showMenu();
              }}
            />
          ) : (
            <>
              <h1 className={styles.menuHeading}>{copy.menu}</h1>
              <div className={styles.searchBox} data-mz-search="">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" />
                </svg>
                <input
                  aria-label={copy.search}
                  type="search"
                  placeholder={copy.search}
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    className={styles.searchClear}
                    aria-label={copy.clear}
                    title={copy.clear}
                    type="button"
                    onClick={clearSearch}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                )}
              </div>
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
                  const simple = product.variants.length <= 1 && !product.modifiers.length;
                  const editInCart = simple && items.length > 1;
                  const canQuickAdd = simple && menu.linked && !editInCart;
                  const productPrice = money(product.variants.length
                    ? Math.min(...product.variants.map((variant) => variant.price))
                    : product.price);
                  return (
                    <article className={styles.card} key={product.id}>
                      <button
                        className={styles.cardOpen}
                        id={"telegram-product-" + product.id}
                        type="button"
                        aria-disabled={cartBusy}
                        onClick={() => openProduct(product)}
                      >
                        <div className={styles.cardMedia}>
                          {product.imageUrl && (
                            <CatalogPhoto key={product.imageUrl} src={product.imageUrl} />
                          )}
                        </div>
                        <span>{product.name}</span>
                        <strong>
                          {product.variants.length > 1 ? (locale === "ru" ? "от " + productPrice : productPrice + "dan") : productPrice}
                        </strong>
                      </button>
                      <div className={styles.cardMediaOverlay}>
                        <div className={styles.cardStepper} role="group"
                          aria-label={telegramQuantityLabel(product.name, locale)}
                          data-quantity={quantity > 0 || undefined}
                          data-configurable={!canQuickAdd || undefined}>
                          {quantity > 0 ? <>
                            <button
                              type="button"
                              className={styles.cardMinus + " mz-compact-control"}
                              data-compact-control="step"
                              disabled={cartBusy}
                              aria-label={telegramQuantityLabel(product.name, locale, "dec")}
                              onClick={() => {
                                if (items.length === 1 && items[0]) void changeQuantity(items[0], "dec", "menu");
                                else if (items.length > 1) void openCart();
                              }}
                            >
                              −
                            </button>
                            <output aria-label={locale === "ru" ? product.name + ": в корзине" : product.name + " savatdagi miqdori"}>{quantity}</output>
                          </> : null}
                          <button
                            type="button"
                            className={(canQuickAdd ? styles.cardPlus : styles.cardChoose) + " mz-compact-control"}
                            data-compact-control={canQuickAdd ? "add" : "choose"}
                            disabled={cartBusy || (canQuickAdd && quantity >= 99)}
                            aria-label={canQuickAdd ? telegramQuantityLabel(product.name, locale, "inc")
                              : (editInCart ? copy.openCart : copy.configure) + ": " + product.name}
                            onClick={() => {
                              if (editInCart) void openCart();
                              else if (!canQuickAdd) openProduct(product);
                              else void quickAdd(product, items[0]);
                            }}
                          >
                            {canQuickAdd ? "+" : editInCart ? copy.cart : copy.configure}
                          </button>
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
                    >
                      <span>{copy.openCart} · {formatStorefrontProductCount(itemCount, locale)}</span>
                      <strong>{money(cart?.total ?? 0)}</strong>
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
  onBack,
  onRefresh,
  onAdded,
  contactPrompt,
}: {
  product: Product;
  linked: boolean;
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
          {copy.productBack}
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
        <div className={`${styles.line} ${styles.productQuantity}`}>
          <strong>{copy.amount}</strong>
          <Stepper
            label={copy.amount}
            value={quantity}
            min={1}
            max={99}
            onChange={(count) => {
              request.current = null;
              setQuantity(count);
            }}
          />
        </div>
      </fieldset>
      {contactPrompt}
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
        <button
          className={`${styles.primary} ${styles.productAdd}`}
          type="button"
          disabled={!linked || busy}
          onClick={add}
        >
          {busy ? copy.adding : copy.add + " · " + money(total)}
        </button>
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
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const { locale } = useTelegramLanguage();
  return (
    <div className={styles.stepper}>
      <button
        type="button"
        className="mz-compact-control"
        data-compact-control="step"
        aria-label={locale === "ru" ? label + ": уменьшить" : label + " kamaytirish"}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <output aria-label={label}>{value}</output>
      <button
        type="button"
        className="mz-compact-control"
        data-compact-control="step"
        aria-label={locale === "ru" ? label + ": увеличить" : label + " oshirish"}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}
