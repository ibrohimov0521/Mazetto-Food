"use client";

import Image from "next/image";
import { AddonIcon } from "@/components/addon-icon";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { DeliveryPoint } from "@/lib/delivery-location";
import {
  TelegramCheckout,
  TelegramOrders,
  type TrackedOrder,
} from "./telegram-checkout";
import styles from "./telegram-menu.module.css";

type TelegramApp = {
  initData: string;
  ready(): void;
  expand(): void;
  openTelegramLink(url: string): void;
  close(): void;
  isVersionAtLeast?(version: string): boolean;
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
  price: number;
  imageUrl: string | null;
  category: { id: string; name: string };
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
    name: string;
    variant: string | null;
    quantity: number;
  }[];
};
type CartAction = "dec" | "inc" | "remove";
type Menu = {
  products: Product[];
  linked: boolean;
  botLink: string | null;
  cart: Cart | null;
};

const money = (value: number | string) =>
  new Intl.NumberFormat("uz-UZ").format(Number(value)) + " so‘m";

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
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [botEntry, setBotEntry] = useState(false);
  const [tab, setTab] = useState<"menu" | "cart" | "checkout" | "orders">(
    "menu",
  );
  const [newest, setNewest] = useState<TrackedOrder | null>(null);
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<Product | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const loading = useRef(false);
  const editingCart = useRef(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartMessage, setCartMessage] = useState("");
  const loadMenu = useCallback(async () => {
    const app = telegram();
    if (loading.current) return;
    if (!app?.initData) {
      setBotEntry(
        ["mazettofood.uz", "www.mazettofood.uz"].includes(
          window.location.hostname,
        ),
      );
      setError(
        "Bu menyuni Mazetto Telegram botidagi «Menyu» tugmasidan oching.",
      );
      return;
    }
    loading.current = true;
    setBotEntry(false);
    app.ready();
    app.expand();
    setError("");
    setSelected(null);
    try {
      const response = await post<Menu>("menu", { initData: app.initData });
      setMenu(response);
      setCart(response.cart);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Menyu yuklanmadi.");
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const request = useCallback(<T,>(action: string, body: object = {}, signal?: AbortSignal) => {
    const initData = telegram()?.initData;
    if (!initData)
      return Promise.reject(new Error("Menyuni Telegram orqali qayta oching."));
    return post<T>("checkout/" + action, { initData, ...body }, signal);
  }, []);

  async function openCart() {
    const initData = telegram()?.initData;
    if (!initData || editingCart.current) return;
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

  async function changeQuantity(
    item: Cart["items"][number],
    operation: CartAction,
  ) {
    const initData = telegram()?.initData;
    if (!initData || editingCart.current) return;
    editingCart.current = true;
    setCartBusy(true);
    setCartMessage("");
    try {
      const next = await post<Cart & { changed: boolean }>("cart/quantity", {
        initData,
        itemId: item.id,
        operation,
        expected: item.quantity,
      });
      setCart(next);
      if (!next.changed)
        setCartMessage("Savat yangilandi. Qatorni qayta tanlang.");
    } catch (cause) {
      setCartMessage(
        cause instanceof Error ? cause.message : "Savatni yangilab bo‘lmadi.",
      );
    } finally {
      editingCart.current = false;
      setCartBusy(false);
    }
  }

  const linkPhone = () => {
    const app = telegram();
    if (app?.requestContact) {
      app.requestContact((shared) => {
        if (shared) void loadMenu();
      });
    } else {
      if (menu?.botLink) app?.openTelegramLink(menu.botLink + "?start");
      app?.close();
    }
  };

  const categories = [
    ...new Map(
      menu?.products.map((product) => [product.category.id, product.category]),
    ).values(),
  ];
  const itemCount =
    cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;

  return (
    <main className={styles.app}>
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
              onClick={() => {
                setTab("menu");
                setSelected(null);
              }}
            >
              Menyu
            </button>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "cart"}
              onClick={openCart}
            >
              Savat · {itemCount}
            </button>
            <button
              type="button"
              disabled={cartBusy}
              aria-pressed={tab === "orders"}
              onClick={() => {
                setTab("orders");
                setSelected(null);
              }}
            >
              Buyurtmalar
            </button>
          </nav>
        )}
      </header>

      {!menu ? (
        <section className={styles.panel} aria-live="polite">
          <h1>Mazetto menyusi</h1>
          <p>{error || "Menyu yuklanmoqda…"}</p>
          {botEntry ? (
            <a className={styles.secondary} href="https://t.me/mazettofoodbot">
              Telegram botini ochish
            </a>
          ) : (
            error && (
              <button
                className={styles.secondary}
                type="button"
                onClick={loadMenu}
              >
                Qayta urinish
              </button>
            )
          )}
        </section>
      ) : (
        <>
          {!menu.linked && (
            <section className={styles.notice}>
              <p>
                Savatdan foydalanish uchun botda telefon raqamingizni bog‘lang.
              </p>
              <button
                className={styles.secondary}
                type="button"
                onClick={linkPhone}
              >
                Telefonni bog‘lash
              </button>
              <button
                className={styles.secondary}
                type="button"
                onClick={loadMenu}
              >
                Yangilash
              </button>
            </section>
          )}
          {error && (
            <p className={styles.notice} role="alert">
              {error}{" "}
              <button
                className={styles.secondary}
                type="button"
                onClick={loadMenu}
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
              <TelegramOrders request={request} newest={newest} />
            ) : null
          ) : tab === "cart" ? (
            <section className={styles.panel}>
              <h1>Savat</h1>
              {cartMessage && <p role="status">{cartMessage}</p>}
              {!itemCount && <p>Savat hozircha bo‘sh.</p>}
              {!!itemCount && (
                <>
                  <ul className={styles.cartList}>
                    {cart?.items.map((item) => (
                      <li key={item.id} className={styles.cartLine}>
                        <strong>
                          {item.name}
                          {item.variant ? " · " + item.variant : ""}
                        </strong>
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
                            className={styles.secondary}
                            aria-label={item.name + "ni savatdan o‘chirish"}
                            onClick={() => void changeQuantity(item, "remove")}
                          >
                            O‘chirish
                          </button>
                        </fieldset>
                      </li>
                    ))}
                  </ul>
                  <div className={styles.total}>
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
                </>
              )}
            </section>
          ) : selected ? (
            <ProductForm
              key={selected.id}
              product={selected}
              linked={menu.linked}
              onBack={() => setSelected(null)}
              onRefresh={loadMenu}
              onAdded={(next) => {
                setCart(next);
                setSelected(null);
                setTab("cart");
              }}
            />
          ) : (
            <>
              <div className={styles.menuIntro}>
                <p>MAZETTO FOOD</p>
                <h1 className={styles.pageTitle}>Menyu</h1>
                <span>Taomni tanlang va savatga qo‘shing</span>
              </div>
              <nav
                className={styles.categories}
                aria-label="Taom kategoriyalari"
              >
                <button
                  type="button"
                  aria-pressed={!category}
                  onClick={() => setCategory("")}
                >
                  Hammasi
                </button>
                {categories.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={category === item.id}
                    onClick={() => setCategory(item.id)}
                  >
                    {item.name}
                  </button>
                ))}
              </nav>
              {!menu.products.length && <p>Menyuda hozircha taom yo‘q.</p>}
              <div className={styles.grid}>
                {menu.products
                  .filter(
                    (product) => !category || category === product.category.id,
                  )
                  .map((product) => (
                    <button
                      className={styles.card}
                      key={product.id}
                      type="button"
                      onClick={() => setSelected(product)}
                    >
                      {product.imageUrl && (
                        <Image
                          src={product.imageUrl}
                          alt=""
                          width={320}
                          height={230}
                          unoptimized
                        />
                      )}
                      <span>{product.name}</span>
                      <strong>
                        {money(product.variants[0]?.price ?? product.price)}
                      </strong>
                    </button>
                  ))}
              </div>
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
}: {
  product: Product;
  linked: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onAdded: (cart: Cart) => void;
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
    <section className={styles.panel}>
      <button
        className={styles.secondary}
        type="button"
        onClick={onBack}
        disabled={busy}
      >
        ‹ Menyuga
      </button>
      {product.imageUrl && (
        <Image
          className={styles.hero}
          src={product.imageUrl}
          alt=""
          width={620}
          height={360}
          unoptimized
        />
      )}
      <h1>{product.name}</h1>
      <fieldset disabled={busy}>
        {product.variants.length > 1 && (
          <div className={styles.options} aria-label="Taom turi">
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
                {item.name} · {money(item.price)}
              </button>
            ))}
          </div>
        )}
        {product.modifiers.map((item) =>
          item.max === 1 ? (
            <label className={styles.line} key={item.id}>
              <span className="flex items-center gap-2">
                <AddonIcon src={item.imageUrl} />
                <span>
                  {item.name}
                  <small>{money(item.price)}</small>
                </span>
              </span>
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={(extras[item.id] ?? 0) > 0}
                disabled={item.min >= 1}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  request.current = null;
                  setExtras((current) => ({
                    ...current,
                    [item.id]: checked ? 1 : 0,
                  }));
                }}
              />
            </label>
          ) : (
            <div className={styles.line} key={item.id}>
              <span className="flex items-center gap-2">
                <AddonIcon src={item.imageUrl} />
                <span>
                  {item.name}
                  <small>{money(item.price)}</small>
                </span>
              </span>
              <Stepper
                label={item.name}
                value={extras[item.id] ?? 0}
                min={item.min}
                max={item.max}
                onChange={(count) => {
                  request.current = null;
                  setExtras({ ...extras, [item.id]: count });
                }}
              />
            </div>
          ),
        )}
        <div className={styles.line}>
          <strong>Miqdor</strong>
          <Stepper
            label="Miqdor"
            value={quantity}
            min={1}
            max={99}
            onChange={(count) => {
              request.current = null;
              setQuantity(count);
            }}
          />
        </div>
        <button
          className={styles.primary}
          type="button"
          disabled={!linked}
          onClick={add}
        >
          {busy ? "Qo‘shilmoqda…" : "Savatga qo‘shish · " + money(total)}
        </button>
      </fieldset>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            className={styles.secondary}
            type="button"
            onClick={onRefresh}
          >
            Menyuni yangilash
          </button>
        </p>
      )}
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
