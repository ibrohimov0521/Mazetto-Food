"use client";
import { createRequestDeadline } from "@mazetto/ui/request-deadline";
import { customerServerErrorMessage } from "./api-error-reference.mjs";
import {
  getMazettoFoodCustomerApiBaseUrl,
  isMazettoFoodHost,
  resolveCustomerApiRequestUrl,
} from "./mazetto-food-host.mjs";
import {
  fetchPublicDataWithRetry,
  logCatalogUpstreamEvent,
} from "./public-fetch.mjs";

export type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
  error?: { message: string | string[]; requestId?: string };
};

export function getApiBaseUrl(): string {
  const hostname = typeof window !== "undefined" ? window.location.hostname : "";
  const tenantApiBaseUrl = getMazettoFoodCustomerApiBaseUrl(hostname);
  if (process.env.NODE_ENV === "production" && tenantApiBaseUrl) {
    return tenantApiBaseUrl;
  }

  if (isMazettoFoodHost(hostname)) {
    return "/api/v1";
  }

  const configuredUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.trim().replace(/\/$/, "");

  if (configuredUrl) {
    return configuredUrl;
  }

  const developmentHost =
    typeof window !== "undefined" ? window.location.hostname : "127.0.0.1";

  return `http://${developmentHost}:4000/api/v1`;
}

export class CustomerApiError extends Error {
  constructor(message:string, readonly status:number, readonly reason?:"INVALID_VERIFICATION_CODE") { super(message); this.name="CustomerApiError"; }
}

type ApiFetchInit = RequestInit & {
  accessToken?: string;
};

const catalogCache = new Map<string, { expiresAt: number; data: unknown }>();
const catalogRequests = new Map<string, Promise<unknown>>();
const catalogTtl = 30_000;

function isRussianCustomerPage(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname;
  return path === "/ru" || path.startsWith("/ru/") ||
    (path === "/telegram" && document.documentElement.lang === "ru");
}

function customerError(uz: string, ru: string): string {
  return isRussianCustomerPage() ? ru : uz;
}

export async function apiFetch<T>(path: string, init?: ApiFetchInit): Promise<T> {
  // Cache only public browsing data. Quotes, branch availability, auth and orders stay fresh.
  const cacheable = typeof window !== "undefined" && init === undefined &&
    /^\/customer\/(?:home|menu\/(?:categories|products)(?:\/[^/?]+)?)(?:\?[^#]*)?$/.test(path);
  if (!cacheable) return requestApi<T>(path, init);

  const key = `${getApiBaseUrl()}${path}`;
  const cached = catalogCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data as T;
  const pending = catalogRequests.get(key);
  if (pending) return pending as Promise<T>;

  const request = requestApi<T>(path).then((data) => {
    if (catalogCache.size >= 100) catalogCache.delete(catalogCache.keys().next().value!);
    catalogCache.set(key, { data, expiresAt: Date.now() + catalogTtl });
    return data;
  }).finally(() => catalogRequests.delete(key));
  catalogRequests.set(key, request);
  return request;
}

async function requestApi<T>(path: string, init?: ApiFetchInit): Promise<T> {
  const { accessToken, headers, ...requestInit } = init ?? {};
  const requestHeaders = new Headers(headers);
  if (requestInit.body != null && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }
  if (accessToken) requestHeaders.set("Authorization", `Bearer ${accessToken}`);
  const deadline = createRequestDeadline(15_000, requestInit.signal);
  const { signal } = deadline;
  let response: Response;
  let payload: ApiEnvelope<T>;
  const isPublicCatalogRequest = init === undefined &&
    /^\/customer\/(?:home|menu\/(?:categories|products)(?:\/[^/?]+)?)(?:\?[^#]*)?$/.test(path);
  const startedAt = Date.now();

  try {
    const requestUrl = resolveCustomerApiRequestUrl(path, getApiBaseUrl());
    const requestOptions = {
      ...requestInit,
      cache: requestInit.cache ?? "no-store",
      headers: requestHeaders,
      credentials: "include",
      signal,
    } satisfies RequestInit;
    if (isPublicCatalogRequest) {
      const result = await fetchPublicDataWithRetry(requestUrl, requestOptions, {
        maxAttempts: 3,
        retryDelayMs: 200,
        timeoutMs: 4000,
      });
      if (result.response === null) {
        logCatalogUpstreamEvent({
          path,
          status: null,
          attempts: result.attempts,
          elapsedMs: Date.now() - startedAt,
          ...(result.error instanceof Error ? { reason: result.error.name } : {}),
        });
        throw result.error;
      }
      response = result.response;
      if (result.attempts > 1 || (!response.ok && response.status !== 404)) {
        logCatalogUpstreamEvent({
          path,
          status: response.status,
          attempts: result.attempts,
          elapsedMs: Date.now() - startedAt,
          recovered: response.ok && result.attempts > 1,
        });
      }
    } else {
      response = await fetch(requestUrl, requestOptions);
    }
    payload = await parseEnvelope<T>(response);
  } catch {
    if (requestInit.signal?.aborted) throw requestInit.signal.reason;
    if (deadline.timedOut()) throw new Error(customerError("Server javobi kechikmoqda. Qayta urinib ko'ring.", "Ответ сервера задерживается. Попробуйте ещё раз."));
    throw new Error(customerError("Server bilan aloqa uzildi. Qayta urinib ko'ring.", "Соединение с сервером прервано. Попробуйте ещё раз."));
  } finally {
    deadline.dispose();
  }

  if (!response.ok || !payload.success || payload.data === undefined) {
    const message=Array.isArray(payload.error?.message)?payload.error.message.join(", "):payload.error?.message;
    const reason=response.status===401 && message==="Invalid or expired verification code" ? "INVALID_VERIFICATION_CODE" : undefined;
    throw new CustomerApiError(getCustomerErrorMessage(response, payload),response.status,reason);
  }

  return payload.data;
}

function getCustomerErrorMessage<T>(response: Response, payload: ApiEnvelope<T>): string {
  if (response.status >= 500) {
    return customerServerErrorMessage(payload.error?.requestId, isRussianCustomerPage() ? "ru" : "uz");
  }

  const backendMessage = Array.isArray(payload.error?.message) ? payload.error.message.join(", ") : payload.error?.message;

  if (backendMessage) {
    if (response.status===401 && backendMessage==="Invalid or expired verification code") {
      return customerError("Kod noto‘g‘ri yoki muddati tugagan. Qayta urinib ko‘ring yoki yangi kod oling.", "Неверный или просроченный код. Попробуйте ещё раз или получите новый.");
    }
    if (backendMessage.includes("Too many")) {
      return customerError("Juda ko'p urinish bo'ldi. Bir oz kutib qayta urinib ko'ring.", "Слишком много попыток. Подождите немного и попробуйте ещё раз.");
    }

    if (
      backendMessage.includes("Unauthorized") ||
      backendMessage.includes("customer bearer token") ||
      backendMessage.includes("customer token")
    ) {
      return customerError("Sessiya muddati tugagan. Telefon raqamingizni qayta tasdiqlang.", "Срок действия сессии истёк. Подтвердите номер телефона ещё раз.");
    }

    if (backendMessage === "Branch is not accepting orders now") {
      return customerError("Tanlangan filial hozir buyurtma qabul qilmayapti. Iltimos, boshqa filial yoki vaqtni tanlang.", "Выбранный филиал сейчас не принимает заказы. Выберите другой филиал или время.");
    }

    if (backendMessage.toLowerCase().includes("yetkazib berish hududidan tashqarida")) {
      return customerError("Manzil yetkazib berish hududidan tashqarida.", "Адрес находится за пределами зоны доставки.");
    }

    if (backendMessage === "Delivery is not available for this branch") {
      return customerError("Tanlangan filialda yetkazib berish mavjud emas.", "В выбранном филиале доставка недоступна.");
    }

    if (backendMessage === "Pickup is not available for this branch") {
      return customerError("Tanlangan filialdan olib ketish hozir mavjud emas.", "Самовывоз из выбранного филиала сейчас недоступен.");
    }

    if (backendMessage === "Product not found or unavailable") {
      return customerError("Savatdagi mahsulotlardan biri hozir mavjud emas. Savatni yangilab ko'ring.", "Один из товаров в корзине больше недоступен. Обновите корзину.");
    }

    if (backendMessage === "Modifier is not available for this product") {
      return customerError("Tanlangan qo'shimchalardan biri bu mahsulot uchun mavjud emas.", "Одна из выбранных добавок недоступна для этого товара.");
    }

    if (backendMessage === "Payment method is not available for customer orders") {
      return customerError("Bu to'lov turi hozircha mavjud emas. Iltimos, naqd to'lovni tanlang.", "Этот способ оплаты сейчас недоступен. Выберите оплату наличными.");
    }

    if (backendMessage === "Checkout attempt is already being processed") {
      return customerError("Buyurtma allaqachon yuborilmoqda. Iltimos, bir necha soniya kuting.", "Заказ уже отправляется. Подождите несколько секунд.");
    }

    return isRussianCustomerPage() ? "Не удалось выполнить запрос. Попробуйте ещё раз." : backendMessage;
  }

  if (response.status === 401) {
    return customerError("Sessiya muddati tugagan. Telefon raqamingizni qayta tasdiqlang.", "Срок действия сессии истёк. Подтвердите номер телефона ещё раз.");
  }

  if (response.status === 404) {
    return customerError("So'ralgan ma'lumot topilmadi.", "Запрошенные данные не найдены.");
  }

  if (response.status >= 500) {
    return customerError("Serverda vaqtinchalik muammo bor. Bir ozdan keyin urinib ko'ring.", "На сервере временная проблема. Попробуйте ещё раз позже.");
  }

  return customerError("So'rov bajarilmadi. Qayta urinib ko'ring.", "Не удалось выполнить запрос. Попробуйте ещё раз.");
}

async function parseEnvelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  try {
    return (await response.json()) as ApiEnvelope<T>;
  } catch {
    return {
      success: false,
      error: {
        message: response.ok
          ? "Server javobini o'qib bo'lmadi."
          : `Server xatosi: ${response.status}`,
      },
    };
  }
}
