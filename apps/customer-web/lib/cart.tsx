"use client";

import { useLocale } from "next-intl";
import { localizeMenuName } from "./customer-display";
import { requestSignal } from "@mazetto/ui/request-deadline";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { apiFetch, getApiBaseUrl } from "./api";
import { useFavorites } from "./use-favorites";
import { customerProfileForStorage } from "./customer-session-storage.mjs";
import { cartItemTotal } from "./cart-item-total.mjs";
import { formatStorefrontMoney } from "./storefront-format.mjs";
import { guestApiFetch } from "./guest-addresses";
import {
  isDeliveryLocation,
  readLastAddressId,
  type SavedAddress,
} from "./delivery-location";
import type { Branch } from "./types";
import dynamic from "next/dynamic";
import { useFulfillmentState, type Fulfillment } from "./fulfillment";
const FulfillmentDialog = dynamic(
  () => import("../components/fulfillment-dialog"),
  { ssr: false },
);

export type CustomerSession = {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  bonusBalance?: string;
  accessToken: string;
  refreshToken?: string;
  tokenType: "Bearer";
};
export type CustomerProfileSession = Omit<
  CustomerSession,
  "accessToken" | "refreshToken" | "tokenType"
> &
  Partial<Pick<CustomerSession, "accessToken" | "refreshToken" | "tokenType">>;
export type CartModifier = {
  modifierId: string;
  name: string;
  price: string;
  quantity?: number;
};
export type CartItem = {
  key: string;
  productId: string;
  productName: string;
  imageUrl?: string | null | undefined;
  variantId?: string | undefined;
  variantName?: string | undefined;
  unitPrice: string;
  quantity: number;
  modifiers: CartModifier[];
  notes?: string;
};
export type CartFlight = {
  id: number;
  imageUrl: string;
  source: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
};
type CartContextValue = {
  customer: CustomerProfileSession | null;
  customerReady: boolean;
  /** Local cart has been restored; independent of network authentication. */
  cartReady: boolean;
  items: CartItem[];
  favoriteIds: string[];
  favoriteCount: number;
  favoriteReady: boolean;
  favoriteError: boolean;
  retryFavorites: () => void;
  favoriteDisabled: (productId: string) => boolean;
  toastMessage: string | null;
  cartPulseId: number;
  cartFlight: CartFlight | null;
  setCustomer: (customer: CustomerSession | null) => void;
  refreshCustomer: () => Promise<CustomerSession | null>;
  addItem: (item: Omit<CartItem, "key">) => boolean;
  fulfillment: Fulfillment | null;
  fulfillmentConfirmed: boolean;
  openFulfillment: () => void;
  updateQuantity: (key: string, quantity: number) => void;
  changeQuantityBy: (key:string, delta:number)=>void;
  removeItem: (key: string) => void;
  clearCart: () => void;
  toggleFavorite: (productId: string) => void;
  isFavorite: (productId: string) => boolean;
  showToast: (message: string) => void;
  triggerCartFlight: (
    imageUrl: string | null | undefined,
    source: DOMRect,
  ) => void;
  finishCartFlight: () => void;
  subtotal: number;
};

const storageKey = "mazetto.customer.cart";
const customerKey = "mazetto.customer.session";
const CartContext = createContext<CartContextValue | null>(null);

function withoutCustomerRefreshToken(
  customer: CustomerProfileSession,
): CustomerProfileSession {
  const safeCustomer = { ...customer };
  delete safeCustomer.refreshToken;
  return safeCustomer;
}
const sourceMenuMediaPaths = new Set([
  "/categories/burger.webp",
  "/categories/chicken-burger.webp",
  "/categories/chicken-lavash.webp",
  "/categories/doner.webp",
  "/categories/drinks.webp",
  "/categories/fast-food.webp",
  "/categories/hot-dog.webp",
  "/categories/lavash.webp",
  "/categories/sauces.webp",
  "/categories/sets.webp",
  "/products/achchiq-big-lavash.webp",
  "/products/achchiq-kurinniy-big-lavash.webp",
  "/products/achchiq-kurinniy-lavash.webp",
  "/products/achchiq-lavash.webp",
  "/products/big-lavash-pishloqli.webp",
  "/products/big-lavash.webp",
  "/products/burger.webp",
  "/products/chesnochniy-sous.webp",
  "/products/chicken-burger-canonical.webp",
  "/products/chicken-chizburger.webp",
  "/products/chicken-hot-dog-katta.webp",
  "/products/chicken-hot-dog-mini.webp",
  "/products/chizburger.webp",
  "/products/doner-blyuda.webp",
  "/products/doner.webp",
  "/products/double-burger.webp",
  "/products/double-chicken-burger.webp",
  "/products/double-chicken-chizburger.webp",
  "/products/double-chizburger.webp",
  "/products/fresh-hot-dog.webp",
  "/products/jaydari-kartoshka-120gr.webp",
  "/products/jaydari-kartoshka-150gr.webp",
  "/products/kampot.webp",
  "/products/karaleviski-hot-dog.webp",
  "/products/kartoshka-fri-katta-120gr.webp",
  "/products/kartoshka-fri-kichik-100gr.webp",
  "/products/katlet-podamashni.webp",
  "/products/katta-qazili-hot-dog.webp",
  "/products/ketchup.webp",
  "/products/kichkina-qazili-hot-dog.webp",
  "/products/klab-senwich-friziz.webp",
  "/products/klab-senwich.webp",
  "/products/kurinniy-big-lavash-pishloqli.webp",
  "/products/kurinniy-big-lavash.webp",
  "/products/kurinniy-doner.webp",
  "/products/kurinniy-lavash-pishloqli.webp",
  "/products/kurinniy-lavash.webp",
  "/products/kurinniy-lukavoyi-kalso-8-ta.webp",
  "/products/kurinniy-sharik-3-dona.webp",
  "/products/kurinniy-sharik-5-dona.webp",
  "/products/lavash-pishloqli.webp",
  "/products/lavash.webp",
  "/products/moxito.webp",
  "/products/naggets-5-dona.webp",
  "/products/ortacha-qazili-hot-dog.webp",
  "/products/pishloqli-sous.webp",
  "/products/salatli-hot-dog-katta.webp",
  "/products/salatli-hot-dog-kichik.webp",
  "/products/salatli-mega-hot-dog.webp",
  "/products/saseska-podomashniy.webp",
  "/products/set-chizburger.webp",
  "/products/set-doner-blyuda-juftligi.webp",
  "/products/set-doner.webp",
  "/products/set-donerda-baraka.webp",
  "/products/set-double-chizburger-juftligi.webp",
  "/products/set-double-chizburger.webp",
  "/products/set-katlet-podomashni-juftligi.webp",
  "/products/set-klab-senwich-juftligi.webp",
  "/products/set-klab-senwich.webp",
  "/products/set-lavash-canonical.webp",
  "/products/set-lavashlar-juftligi.webp",
  "/products/set-lavashlar-uchligi.webp",
  "/products/set-oilaviy.webp",
  "/products/set-qazili-hot-dog.webp",
  "/products/set-salatli-hot-dog.webp",
  "/products/set-tandir-lavash-juftligi.webp",
  "/products/set-xaggi-uchligi.webp",
  "/products/set-xaggi.webp",
  "/products/shashlik-katletli-hot-dog.webp",
  "/products/shashlikli-hot-dog.webp",
  "/products/tandir-lavash-pishloqli.webp",
  "/products/tandir-lavash.webp",
  "/products/ultra-qazili-hot-dog.webp",
  "/products/xaggi.webp",
]);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const locale = useLocale();
  const [items, setItems] = useState<CartItem[]>([]);
  const [customer, setCustomerState] = useState<CustomerProfileSession | null>(
    null,
  );
  const [customerReady, setCustomerReady] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const favorites = useFavorites(customer, customerReady, locale, setToastMessage);
  const [cartPulseId, setCartPulseId] = useState(0);
  const [cartFlight, setCartFlight] = useState<CartFlight | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const fulfillment = useFulfillmentState(customer?.id);
  const [fulfillmentOpen, setFulfillmentOpen] = useState(false);
  const owner = customer?.id ?? "guest";
  const { fulfillmentReady, selectFulfillment } = fulfillment;

  useEffect(() => {
    if (!hydrated || !fulfillmentReady || fulfillment.fulfillment) return;
    let cancelled = false;
    const request = customer?.accessToken ? apiFetch : guestApiFetch;
    // Restoring the saved address is only needed once the visitor reaches the
    // cart, so it waits for an idle frame instead of competing with hydration.
    const restore = () =>
      void Promise.all([
        request<SavedAddress[]>("/customer/me/addresses", {
          ...(customer?.accessToken
            ? { accessToken: customer.accessToken }
            : {}),
        }),
        apiFetch<Branch[]>("/customer/branches"),
      ])
        .then(([addresses, branches]) => {
          if (cancelled) return;
          const valid = addresses.filter((entry) =>
            isDeliveryLocation(entry.location),
          );
          const address =
            valid.find((entry) => entry.id === readLastAddressId(owner)) ??
            valid[0];
          const branch = branches.find(
            (entry) => entry.deliveryEnabled !== false,
          );
          if (address && branch)
            selectFulfillment({
              type: "DELIVERY",
              branchId: branch.id,
              branchName: branch.name,
              branchAddress: branch.address ?? "",
              location: address.location,
            });
        })
        .catch(() => {
          // The address dialog provides retry and manual selection if restoration fails.
        });

    const idle = typeof window.requestIdleCallback === "function";
    const handle = idle
      ? window.requestIdleCallback(restore, { timeout: 4000 })
      : window.setTimeout(restore, 1200);
    return () => {
      cancelled = true;
      if (idle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [
    hydrated,
    fulfillmentReady,
    fulfillment.fulfillment,
    customer?.accessToken,
    owner,
    selectFulfillment,
  ]);

  useEffect(() => {
    setItems(readStoredValue<CartItem[]>(storageKey, []));
    const legacyCustomer = readStoredValue<CustomerProfileSession | null>(
      customerKey,
      null,
    );
    const browserCustomer = legacyCustomer
      ? (customerProfileForStorage(legacyCustomer) as CustomerProfileSession)
      : null;
    // Access and refresh tokens stay out of localStorage; the refresh cookie
    // restores an in-memory access token before authenticated pages render.
    setCustomerState(browserCustomer);
    if (browserCustomer) {
      window.localStorage.setItem(customerKey, JSON.stringify(browserCustomer));
    }
    void fetch(`${getCustomerApiBaseUrl()}/customer/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        legacyCustomer?.refreshToken
          ? { refreshToken: legacyCustomer.refreshToken }
          : {},
      ),
      signal: requestSignal(15_000),
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) {
          if (response.status === 401 && browserCustomer) {
            setCustomerState(null);
            window.localStorage.removeItem(customerKey);
          }
          return;
        }
        const payload = (await response.json()) as {
          data?: {
            customer: Omit<
              CustomerSession,
              "accessToken" | "refreshToken" | "tokenType"
            >;
            tokens: Pick<
              CustomerSession,
              "accessToken" | "refreshToken" | "tokenType"
            >;
          };
        };
        if (!payload.data) return;
        const migrated = withoutCustomerRefreshToken({
          ...payload.data.customer,
          ...payload.data.tokens,
        });
        setCustomerState(migrated);
        window.localStorage.setItem(
          customerKey,
          JSON.stringify(customerProfileForStorage(migrated)),
        );
      })
      .catch(() => undefined)
      .finally(() => setCustomerReady(true));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated)
      window.localStorage.setItem(storageKey, JSON.stringify(items));
  }, [hydrated, items]);


  useEffect(() => {
    if (!toastMessage) {
      return;
    }

    const isCartNotice = / savatga qo['‘’]shildi$/u.test(toastMessage);
    const timeout = window.setTimeout(() => setToastMessage(null), isCartNotice ? 1600 : 2400);
    return () => window.clearTimeout(timeout);
  }, [toastMessage, cartPulseId]);

  const setCustomer = useCallback(function setCustomer(
    customer: CustomerSession | null,
  ) {
    const browserCustomer = customer
      ? withoutCustomerRefreshToken(customer)
      : null;
    setCustomerState(browserCustomer);
    setCustomerReady(true);

    if (browserCustomer) {
      window.localStorage.setItem(
        customerKey,
        JSON.stringify(customerProfileForStorage(browserCustomer)),
      );
    } else {
      window.localStorage.removeItem(customerKey);
      void fetch(`${getCustomerApiBaseUrl()}/customer/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        credentials: "include",
      }).catch(() => undefined);
    }
  }, []);

  const refreshCustomer = useCallback(async () => {
    if (!customer) {
      return null;
    }

    try {
      const response = await fetch(
        `${getCustomerApiBaseUrl()}/customer/auth/refresh`,
        {
          // The refresh token is sent automatically as an HttpOnly cookie.
          body: "{}",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          method: "POST",
          credentials: "include",
          signal: requestSignal(15_000),
        },
      );
      const payload = (await response.json()) as {
        success: boolean;
        data?: {
          customer: Omit<
            CustomerSession,
            "accessToken" | "refreshToken" | "tokenType"
          >;
          tokens: Pick<
            CustomerSession,
            "accessToken" | "refreshToken" | "tokenType"
          >;
        };
      };

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error("Customer refresh failed");
      }

      const nextCustomer = {
        ...payload.data.customer,
        ...payload.data.tokens,
      };
      setCustomer(nextCustomer);
      return nextCustomer;
    } catch {
      setCustomer(null);
      return null;
    }
  }, [customer, setCustomer]);

  const subtotal = useMemo(
    () => items.reduce((total, item) => total + cartItemTotal(item), 0),
    [items],
  );

  const commitItem = useCallback((item: Omit<CartItem, "key">) => {
    const key = cartItemKey(item);
    setItems((current) => {
      const existing = current.find((candidate) => candidate.key === key);

      if (existing) {
        return current.map((candidate) =>
          candidate.key === key
            ? { ...candidate, quantity: candidate.quantity>=99?candidate.quantity:Math.min(99,candidate.quantity + item.quantity) }
            : candidate,
        );
      }

      return [...current, { ...item, quantity:Math.min(99,item.quantity), key }];
    });
    setCartPulseId((current) => current + 1);
    setToastMessage(`${localizeMenuName(item.productName, locale)} savatga qo‘shildi`);
  }, [locale]);

  const value: CartContextValue = {
    customer,
    customerReady,
    cartReady: hydrated,
    items,
    ...favorites,
    toastMessage,
    cartPulseId,
    cartFlight,
    setCustomer,
    refreshCustomer,
    fulfillment: fulfillment.fulfillment,
    fulfillmentConfirmed: fulfillment.fulfillmentConfirmed,
    openFulfillment() {
      setFulfillmentOpen(true);
    },
    /*
     * Savatga qo'shish HECH QACHON to'sib qo'yilmaydi.
     *
     * Ilgari birinchi "+" filial va xaritali manzil dialogini ochardi va
     * `false` qaytarardi: dialog yopilsa mahsulot yo'qolardi, toast ham
     * chiqmasdi — mijoz "tugma ishlamayapti" deb o'ylardi. Menyu narxlari
     * filialga bog'liq emas, yakuniy summa esa checkout'dagi kotirovkada
     * qaytadan hisoblanadi, shuning uchun manzilsiz savat to'ldirish xavfsiz.
     *
     * Manzil/filial checkout'da so'raladi va `validate()` uni majburiy
     * qiladi — ya'ni talab yo'qolmadi, faqat keyinroq surildi.
     */
    addItem(item) {
      const known=items.find(line=>line.key===cartItemKey(item));
      if (!Number.isSafeInteger(item.quantity)||item.quantity<1||(known?.quantity??0)+item.quantity>99) {setToastMessage(locale==="ru"?"Не более 99 единиц одной позиции.":"Bir turdagi mahsulot 99 donadan oshmasligi kerak.");return false;}
      commitItem(item);
      return true;
    },
    updateQuantity(key, quantity) {
      setItems((current) =>
        current
          .map((item) => (item.key === key ? { ...item, quantity: Math.min(99, quantity) } : item))
          .filter((item) => item.quantity > 0),
      );
    },
    changeQuantityBy(key,delta) {
      setItems(current=>current.map(item=>item.key===key?{...item,quantity:delta>0?Math.max(item.quantity,Math.min(99,item.quantity+delta)):item.quantity+delta}:item).filter(item=>item.quantity>0));
    },
    removeItem(key) {
      setItems((current) => current.filter((item) => item.key !== key));
    },
    clearCart() {
      setItems([]);
    },
    showToast(message) {
      setToastMessage(message);
    },
    triggerCartFlight(imageUrl, source) {
      if (
        !imageUrl ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        source.bottom < 0 ||
        source.top > window.innerHeight
      )
        return;
      setCartFlight({
        id: Date.now(),
        imageUrl: productImage(imageUrl),
        source: {
          left: source.left,
          top: source.top,
          width: source.width,
          height: source.height,
        },
      });
    },
    finishCartFlight() {
      setCartFlight(null);
    },
    subtotal,
  };

  return (
    <CartContext.Provider value={value}>
      {children}
      {fulfillmentOpen ? (
        <FulfillmentDialog
          initial={fulfillment.fulfillment}
          onInvalidate={fulfillment.resetFulfillment}
          onClose={() => {
            setFulfillmentOpen(false);
          }}
          onConfirm={(selection) => {
            fulfillment.selectFulfillment(selection);
            setFulfillmentOpen(false);
          }}
        />
      ) : null}
    </CartContext.Provider>
  );
}

export function useCart() {
  const value = useContext(CartContext);

  if (!value) {
    throw new Error("useCart must be used inside CartProvider");
  }

  return value;
}

export function formatMoney(value: string | number, locale = "uz"): string {
  return formatStorefrontMoney(value, locale);
}

export function cartItemKey(item: {
  productId: string;
  variantId?: string | undefined;
  modifiers?: { modifierId: string; quantity?: number }[];
  notes?: string;
}): string {
  const modifiers = (item.modifiers ?? [])
    .map((modifier) => [modifier.modifierId, modifier.quantity ?? 1] as const)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([modifierId, quantity]) =>
      quantity > 1 ? `${modifierId}:${quantity}` : modifierId,
    )
    .join(".");
  return `${item.productId}-${item.variantId ?? "base"}-${modifiers}-${item.notes ?? ""}`;
}

export function productImage(imageUrl?: string | null): string {
  if (!imageUrl) {
    return "";
  }

  const sourcePath = getSourceMenuPath(imageUrl);
  if (sourcePath && sourceMenuMediaPaths.has(sourcePath)) {
    return `/menu-media/source${sourcePath}`;
  }

  if (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")) {
    return imageUrl;
  }

  if (imageUrl.startsWith("/")) {
    const mediaUrl = process.env.NEXT_PUBLIC_MEDIA_URL?.replace(/\/$/, "");
    return mediaUrl ? `${mediaUrl}${imageUrl}` : imageUrl;
  }

  return imageUrl;
}

export function sourceMenuImage(imageUrl?: string | null): string {
  const sourcePath = getSourceMenuPath(imageUrl);

  if (!sourcePath) {
    return "";
  }

  if (sourceMenuMediaPaths.has(sourcePath)) {
    return `/menu-media/source${sourcePath}`;
  }

  return "";
}

function getSourceMenuPath(imageUrl?: string | null): string {
  if (!imageUrl) {
    return "";
  }

  if (imageUrl.startsWith("/")) {
    return imageUrl;
  }

  if (!imageUrl.startsWith("http://") && !imageUrl.startsWith("https://")) {
    return "";
  }

  try {
    const mediaUrl = process.env.NEXT_PUBLIC_MEDIA_URL?.replace(/\/$/, "");
    const parsedImageUrl = new URL(imageUrl);

    if (!mediaUrl) {
      return "";
    }

    const parsedMediaUrl = new URL(mediaUrl);
    return parsedImageUrl.origin === parsedMediaUrl.origin
      ? parsedImageUrl.pathname
      : "";
  } catch {
    return "";
  }
}

function getCustomerApiBaseUrl(): string {
  return getApiBaseUrl();
}

function readStoredValue<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    window.localStorage.removeItem(key);
    return fallback;
  }
}
