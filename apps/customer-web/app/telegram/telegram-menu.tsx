"use client";

import Image from "next/image";
import { CatalogCategoryIcon } from "../../../../packages/ui/src/catalog-category-icon";
import type { Category } from "@/lib/types";
import { ProductAddons } from "@/components/product-addons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useCheckoutKeyboard } from "@/lib/use-checkout-keyboard";
import { createMediaRemotePattern } from "@/lib/media-remote-pattern.mjs";
import { loadTelegramBridge } from "@/lib/telegram-sdk.mjs";
import type { DeliveryPoint } from "@/lib/delivery-location";
import {
  TelegramCheckout,
  TelegramOrders,
  type TrackedOrder,
} from "./telegram-checkout";
import { TelegramProfile } from "./telegram-profile";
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

const moneyFormat = new Intl.NumberFormat("uz-UZ");
const money = (value: number | string) =>
  moneyFormat.format(Number(value)) + " so‘m";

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
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [botEntry, setBotEntry] = useState(false);
  const [tab, setTab] = useState<"menu" | "cart" | "checkout" | "orders">(
    "menu",
  );
  const [newest, setNewest] = useState<TrackedOrder | null>(null);
  const [category, setCategory] = useState("");
  const [miniCategory, setMiniCategory] = useState("");
  const selectCategory = (id: string) => {
    if (id !== category) setMiniCategory("");
    setCategory(id);
  };
  const [query, setQuery] = useState("");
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
        setError("Bu menyuni Mazetto Telegram botidagi «Menyu» tugmasidan oching.");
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
        setContactMessage(
          "Telefon hali bog‘lanmagan. Botdagi holatni tekshiring yoki «Yangilash»ni bosing.",
        );
      if (keepProduct)
        setSelected(
          (current) =>
            response.products.find(({ id }) => id === current?.id) ?? null,
        );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Menyu yuklanmadi.");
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
          new Error("Menyuni Telegram orqali qayta oching."),
        );
      return post<T>("checkout/" + action, { initData, ...body }, signal);
    },
    [],
  );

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
        cause instanceof Error ? cause.message : "Savat yuklanmadi.",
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

  async function quickAdd(product: Product, item?: Cart["items"][number]) {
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
    setMenuMessage("");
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
      setMenuMessage(product.name + " savatga qo‘shildi.");
    } catch (cause) {
      setMenuMessage(cause instanceof Error ? cause.message : "Savatga qo‘shilmadi.");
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
        setMessage("Savat yangilandi. Qayta urinib ko‘ring.");
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : "Savatni yangilab bo‘lmadi.",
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
            setContactMessage("Telefon yuborildi. Bog‘lanishni tekshiryapmiz…");
            void loadMenu(true);
          } else {
            setContactMessage(
              "Telefon ulashilmadi. Menyuni ko‘rishda davom etishingiz yoki qayta urinishingiz mumkin.",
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
        "Bot chatida telefonni ulashing, keyin menyuga qaytib «Yangilash»ni bosing.",
      );
    } else {
      setContactMessage(
        "Telefonni Mazetto botidagi tugma orqali ulashing va menyuni qayta oching.",
      );
    }
  };

  function contactPrompt(reason: string) {
    return (
      <div className={styles.contactPrompt}>
        <p>{reason}</p>
        <div className={styles.actionRow}>
          <button className={styles.primary} type="button" onClick={linkPhone}>
            Telefonni bog‘lash
          </button>
          <button
            className={styles.secondary}
            type="button"
            onClick={() => void loadMenu(true)}
          >
            Yangilash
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
  const itemsByProduct = new Map<string, Cart["items"]>();
  for (const item of (catalogVisible ? cart?.items : null) ?? []) {
    if (!item.productId) continue;
    const items = itemsByProduct.get(item.productId) ?? [];
    items.push(item);
    itemsByProduct.set(item.productId, items);
  }
  const productImages = useMemo(
    () => new Map(menu?.products.map(({ id, imageUrl }) => [id, imageUrl])),
    [menu?.products],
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
          <nav className={styles.tabs} aria-label="Menyu, savat va buyurtmalar">
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "menu"}
              onClick={showMenu}
            >
              Menyu
            </button>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "cart" || tab === "checkout"}
              onClick={openCart}
            >
              Savat · {itemCount}
            </button>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "orders"}
              onClick={() => {
                rememberMenu();
                setMenuMessage("");
                setTab("orders");
                setSelected(null);
              }}
            >
              Buyurtmalar
            </button>
          </nav>
        )}
        {menu && (
          <TelegramProfile />
        )}
      </header>

      {!menu ? (
        <section className={styles.panel} aria-live="polite">
          <h1>Mazetto menyusi</h1>
          <p>{error || "Menyu yuklanmoqda…"}</p>
          {botEntry ? (
            <div className={styles.actionRow}>
              <a className={styles.primary} href="https://t.me/mazettofoodbot">
                Telegram botini ochish
              </a>
              <a className={styles.secondary} href="/menu">
                Saytda menyuni ko‘rish
              </a>
            </div>
          ) : (
            error && (
              <button
                className={styles.secondary}
                type="button"
                onClick={() => void loadMenu()}
              >
                Qayta urinish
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
                Yangilash
              </button>
            </p>
          )}
          {tab === "checkout" ? (
            <TelegramCheckout
              request={request}
              locateDevice={locateInTelegram}
              onBack={openCart}
              onComplete={(order) => {
                setNewest(order);
                setCart(null);
                setTab("orders");
              }}
            />
          ) : tab === "orders" ? (
            menu.linked ? (
              <TelegramOrders request={request} newest={newest} onBrowse={showMenu} />
            ) : (
              <section className={styles.panel}>
                <h1>Buyurtmalar</h1>
                {contactPrompt(
                  "Buyurtmalaringizni ko‘rish uchun telefon raqamingizni bog‘lang.",
                )}
              </section>
            )
          ) : tab === "cart" ? (
            <section className={`${styles.panel} ${styles.actionPanel}`} data-action-docked={itemCount > 0}>
              <h1>Savat</h1>
              {cartMessage && <p role="status">{cartMessage}</p>}
              {!menu.linked
                ? contactPrompt(
                    "Savatdan foydalanish uchun telefon raqamingizni bog‘lang.",
                  )
                : !itemCount &&
                  !cartBusy &&
                  !cartMessage && (
                    <div className={styles.contactPrompt}>
                      <p>Savat hozircha bo‘sh.</p>
                      <button
                        className={styles.primary}
                        type="button"
                        onClick={showMenu}
                      >
                        Menyuga o‘tish
                      </button>
                    </div>
                  )}
              {cartBusy && <p role="status">Savat yangilanmoqda…</p>}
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
                              aria-label="Tanlangan qo‘shimchalar"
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
                              label={item.name + " soni"}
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
                              aria-label={item.name + "ni savatdan o‘chirish"}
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
                  <div className={`${styles.actionDock} ${styles.actionDockWithTotal}`}>
                    <div className={styles.actionTotal}>
                      <span>Jami</span>
                      <strong>{money(cart?.total ?? 0)}</strong>
                    </div>
                    <button
                      className={styles.primary}
                      type="button"
                      disabled={cartBusy}
                      onClick={() => setTab("checkout")}
                    >
                      Buyurtma berish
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
                      "Savatga qo‘shish uchun telefon raqamingizni bog‘lang.",
                    )
                  : null
              }
              onAdded={(next) => {
                setCart(next);
                setMenuMessage(selected.name + " savatga qo‘shildi.");
                showMenu();
              }}
            />
          ) : (
            <>
              <h1 className={styles.menuHeading}>Menyu</h1>
              <div className={styles.searchBox}>
                <input
                  aria-label="Taom qidirish"
                  type="search"
                  placeholder="Taom qidirish"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    className={styles.secondary}
                    type="button"
                    onClick={() => setQuery("")}
                  >
                    Tozalash
                  </button>
                )}
              </div>
              <nav
                ref={categoriesRef}
                className={styles.categories}
                aria-label="Taom kategoriyalari"
              >
                <button
                  type="button"
                  aria-pressed={!activeCategory}
                  onClick={() => selectCategory("")}
                >
                  Hammasi
                </button>
                {categories.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activeCategory === item.id}
                    onClick={() => selectCategory(item.id)}
                  >
                    {item.code && <CatalogCategoryIcon code={item.code} className={styles.categoryIcon ?? ""} />}
                    {item.name}
                  </button>
                ))}
              </nav>
              {miniCategories.length > 0 && (
                <nav key={activeCategory} className={`${styles.categories} ${styles.miniCategories}`} aria-label="Ichimlik turlari">
                  <button type="button" aria-pressed={!activeMiniCategory} onClick={() => setMiniCategory("")}>
                    Barchasi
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
                      ? "Mos taom topilmadi."
                      : "Menyuda hozircha taom yo‘q."}
                  </p>
                  {!!menu.products.length && (
                    <button
                      className={styles.secondary}
                      type="button"
                      onClick={() => {
                        setQuery("");
                        selectCategory("");
                      }}
                    >
                      Barcha taomlarni ko‘rish
                    </button>
                  )}
                </div>
              )}
              <div className={styles.grid}>
                {products.map((product) => {
                  const items = itemsByProduct.get(product.id) ?? [];
                  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
                  const simple = product.variants.length <= 1 && !product.modifiers.length;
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
                          {money(
                            product.variants.length
                              ? Math.min(...product.variants.map((variant) => variant.price))
                              : product.price,
                          )}
                          {product.variants.length > 1 ? "dan" : ""}
                        </strong>
                      </button>
                      <div className={styles.cardMediaOverlay}>
                        <div className={styles.cardStepper} role="group" aria-label={product.name + " miqdori"}>
                          <button
                            type="button"
                            className={styles.cardMinus}
                            disabled={cartBusy || !quantity}
                            aria-label={product.name + " miqdorini kamaytirish"}
                            onClick={() => {
                              if (items.length === 1 && items[0]) void changeQuantity(items[0], "dec", "menu");
                              else if (items.length > 1) void openCart();
                            }}
                          >
                            −
                          </button>
                          <output aria-label={product.name + " savatdagi miqdori"}>{quantity}</output>
                          <button
                            type="button"
                            className={styles.cardPlus}
                            disabled={cartBusy || (simple && items.length === 1 && quantity >= 99)}
                            aria-label={product.name + " miqdorini oshirish"}
                            onClick={() => {
                              if (simple && items.length > 1) void openCart();
                              else void quickAdd(product, items[0]);
                            }}
                          >
                            +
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
                      <span>Savatni ochish · {itemCount} ta</span>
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
      setError(cause instanceof Error ? cause.message : "Savatga qo‘shilmadi.");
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
          ‹ Menyuga
        </button>
      </div>
      <h1>{product.name}</h1>
      {product.description && (
        <p className={styles.productDescription}>{product.description}</p>
      )}
      <fieldset disabled={busy}>
        {product.variants.length > 1 && (
          <div className={`${styles.options} ${styles.productVariants}`} role="group" aria-label="Taom turi">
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
          <strong>Taom miqdori</strong>
          <Stepper
            label="Taom miqdori"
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
              Menyuni yangilash
            </button>
          </div>
        )}
        <button
          className={`${styles.primary} ${styles.productAdd}`}
          type="button"
          disabled={!linked || busy}
          onClick={add}
        >
          {busy ? "Qo‘shilmoqda…" : "Savatga qo‘shish · " + money(total)}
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
  return (
    <div className={styles.stepper}>
      <button
        type="button"
        aria-label={label + " kamaytirish"}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <output aria-label={label}>{value}</output>
      <button
        type="button"
        aria-label={label + " oshirish"}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}
